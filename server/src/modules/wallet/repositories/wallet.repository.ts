import { Wallet, WalletTransaction, type IEnergyMarker, type IRequestHold, type IWallet, type IWalletTransaction, type WalletTxnType } from "../models/wallet.model.js";
import { Types } from "mongoose";
import { MARKER_RETENTION_MS } from "../../payment/energyPayment.constants.js";

export class WalletRepository {
  /** The driver's wallet, created with a zero balance the first time it is needed. */
  async ensure(userId: string): Promise<IWallet> {
    return (await Wallet.findOneAndUpdate({ userId }, { $setOnInsert: { balancePaise: 0 } }, { upsert: true, returnDocument: "after", setDefaultsOnInsert: true }))!;
  }

  /** Takes the amount only when the balance covers it, in one step. Null when it does not. */
  async debit(userId: string, amountPaise: number): Promise<IWallet | null> {
    return await Wallet.findOneAndUpdate({ userId, balancePaise: { $gte: amountPaise } }, { $inc: { balancePaise: -amountPaise } }, { returnDocument: "after" });
  }

  /**
   * The booking fee for a request key, taken at most once, by the request with the newest generation `gen` (the claim's
   * generation, which only grows). Each branch is one atomic update on the wallet document, so no two workers can both win:
   *  - no entry for the key: take the fee and record {key, gen, held}.
   *  - an older generation holds it: adopt it (record the new generation); nothing is taken again.
   *  - an older generation gave it back: take it again under the new generation (a new attempt).
   * Everything else is refused without touching the wallet: the same generation again (already_held), a booking already
   * settled (settled), a newer generation owns the key (fenced: this worker is stale), or too little money (insufficient).
   */
  async holdForRequest(
    userId: string,
    amountPaise: number,
    key: string,
    gen: number,
    bookingId?: Types.ObjectId,
  ): Promise<{ status: "held" | "already_held" | "settled" | "fenced" | "insufficient"; wallet?: IWallet }> {
    // An older server dropped entries after a while. A key whose entry went that way carries on counting from its history
    // lines, so its new fee gets lines of its own and an old refund line is never read as this fee's.
    const cycle = await this.nextCycle(userId, key);
    const take = await Wallet.findOneAndUpdate(
      { userId, balancePaise: { $gte: amountPaise }, "requestHolds.key": { $ne: key } },
      { $inc: { balancePaise: -amountPaise }, $push: { requestHolds: { key, gen, state: "held", cycle, ...(bookingId ? { at: new Date(), bookingId } : {}) } } },
      { returnDocument: "after" },
    );
    if (take) return { status: "held", wallet: take };
    const adopted = await Wallet.findOneAndUpdate(
      { userId, requestHolds: { $elemMatch: { key, gen: { $lt: gen }, state: "held" } } },
      { $set: { "requestHolds.$.gen": gen, ...(bookingId ? { "requestHolds.$.bookingId": bookingId } : {}) } },
      { returnDocument: "after" },
    );
    if (adopted) return { status: "already_held", wallet: adopted };
    const retaken = await Wallet.findOneAndUpdate(
      { userId, balancePaise: { $gte: amountPaise }, requestHolds: { $elemMatch: { key, gen: { $lt: gen }, state: "released" } } },
      {
        $inc: { balancePaise: -amountPaise, "requestHolds.$.cycle": 1 },
        // A new fee: its own time, and nothing left of an earlier one's troubles.
        $set: { "requestHolds.$.gen": gen, "requestHolds.$.state": "held", ...(bookingId ? { "requestHolds.$.at": new Date(), "requestHolds.$.bookingId": bookingId } : {}) },
        $unset: { "requestHolds.$.owesLines": "", "requestHolds.$.lined": "", "requestHolds.$.attempts": "", "requestHolds.$.retryAt": "", "requestHolds.$.lastError": "" },
      },
      { returnDocument: "after" },
    );
    if (retaken) return { status: "held", wallet: retaken };
    const entry = await this.holdEntry(userId, key);
    if (!entry) return { status: "insufficient" };
    if (entry.gen > gen || (entry.gen === gen && entry.state === "released")) return { status: "fenced" };
    if (entry.state === "settled") return { status: "settled" };
    return { status: entry.gen === gen ? "already_held" : "insufficient" };
  }

  /** One more than the highest cycle the history has a line for under this key; 0 for a key with none. */
  private async nextCycle(userId: string, key: string): Promise<number> {
    // Every `key#<cycle>`: "$" is the character after "#".
    const lines = await WalletTransaction.find({ userId, type: { $in: ["booking", "refund"] }, requestKey: { $type: "string", $gte: `${key}#`, $lt: `${key}$` } }, { requestKey: 1 }).lean();
    return lines.reduce((next, l) => Math.max(next, Number(l.requestKey!.slice(key.length + 1)) + 1 || 0), 0);
  }

  /** Gives back the fee held for this key, once, and by the generation that holds it or a newer one (an older, stale worker is refused). Null when nothing is held for it. */
  async releaseForRequest(userId: string, amountPaise: number, key: string, gen: number): Promise<IWallet | null> {
    return await Wallet.findOneAndUpdate(
      { userId, requestHolds: { $elemMatch: { key, gen: { $lte: gen }, state: "held" } } },
      { $inc: { balancePaise: amountPaise }, $set: { "requestHolds.$.state": "released", "requestHolds.$.gen": gen } },
      { returnDocument: "after" },
    );
  }

  /** The booking is saved and holds the fee: record that, only for the generation that holds it. False when this worker is not the holder. */
  async settleRequest(userId: string, key: string, gen: number): Promise<boolean> {
    const res = await Wallet.updateOne(
      { userId, requestHolds: { $elemMatch: { key, gen: { $lte: gen }, state: "held" } } },
      { $set: { "requestHolds.$.state": "settled", "requestHolds.$.gen": gen } },
    );
    return res.modifiedCount === 1;
  }

  /**
   * Gives the booking fee back because the booking itself was rejected or cancelled, by flipping the key's entry to released
   * in the same atomic update as the credit. Whatever generation holds it. Of the workers and cleanups that could give this
   * fee back (a refusing request worker, an owner rejection, an expiry, a cancellation), exactly one flips the entry, so the
   * fee returns once. Null when it was already given back or is not tracked.
   */
  async releaseForBooking(userId: string, amountPaise: number, key: string, cycle: number): Promise<IWallet | null> {
    return await Wallet.findOneAndUpdate(
      // Only the booking's own cycle: an older booking can never give back the fee of a newer one. Entries from before cycles existed have none, and count as 0.
      { userId, requestHolds: { $elemMatch: { key, cycle: cycle === 0 ? { $in: [0, null] } : cycle, state: { $in: ["held", "settled"] } } } },
      { $inc: { balancePaise: amountPaise }, $set: { "requestHolds.$.state": "released" } },
      { returnDocument: "after" },
    );
  }

  /**
   * Credits a booking fee that has no entry any more (an older server dropped it) and has no refund line either, and writes the evidence
   * in the same atomic update: a released entry for this key and cycle. So whatever happens next (a crash before the history
   * line, a retry, another close), the fee is credited once: a second call finds the entry and credits nothing. Null when an
   * entry for the key exists (use releaseForBooking) .
   */
  async creditUntracked(userId: string, amountPaise: number, key: string, cycle: number): Promise<IWallet | null> {
    return await Wallet.findOneAndUpdate(
      { userId, "requestHolds.key": { $ne: key } },
      { $inc: { balancePaise: amountPaise }, $push: { requestHolds: { key, gen: 0, state: "released", cycle } } },
      { returnDocument: "after" },
    );
  }

  /**
   * The wallets with a fee for the reconciler to look at: held since `cutoff` or before, or given back with its history lines
   * still to write, and not waiting out a failed try. Holds with no time (from before it was kept) are never returned.
   */
  dueHolds(cutoff: Date, now: Date): AsyncIterable<Pick<IWallet, "userId" | "requestHolds">> {
    return Wallet.find(
      { requestHolds: { $elemMatch: { $and: [{ $or: [{ state: "held", at: { $lte: cutoff } }, { owesLines: true }] }, { $or: [{ retryAt: null }, { retryAt: { $lte: now } }] }] } } },
      { userId: 1, requestHolds: 1 },
    )
      .lean()
      .cursor();
  }

  /** Moves a held fee to a newer generation, so the worker that had it can neither settle it nor give it back. Takes no money. */
  async adoptHold(userId: string, key: string, gen: number): Promise<boolean> {
    const res = await Wallet.updateOne({ userId, requestHolds: { $elemMatch: { key, gen: { $lt: gen }, state: "held" } } }, { $set: { "requestHolds.$.gen": gen } });
    return res.modifiedCount === 1;
  }

  /** As releaseForRequest, for a fee nobody is coming back for: the same update notes that the history lines are still owed. */
  async releaseAbandonedHold(userId: string, amountPaise: number, key: string, gen: number): Promise<IWallet | null> {
    return await Wallet.findOneAndUpdate(
      { userId, requestHolds: { $elemMatch: { key, gen: { $lte: gen }, state: "held" } } },
      { $inc: { balancePaise: amountPaise }, $set: { "requestHolds.$.state": "released", "requestHolds.$.gen": gen, "requestHolds.$.owesLines": true } },
      { returnDocument: "after" },
    );
  }

  /** Nothing is left to do for this key's abandoned fee. */
  async clearHoldWork(userId: string, key: string): Promise<void> {
    await Wallet.updateOne(
      { userId, "requestHolds.key": key },
      { $unset: { "requestHolds.$.owesLines": "", "requestHolds.$.attempts": "", "requestHolds.$.retryAt": "", "requestHolds.$.lastError": "" } },
    );
  }

  async deferHold(userId: string, key: string, attempts: number, retryAt: Date, reason: string): Promise<void> {
    await Wallet.updateOne({ userId, "requestHolds.key": key }, { $set: { "requestHolds.$.attempts": attempts, "requestHolds.$.retryAt": retryAt, "requestHolds.$.lastError": reason } });
  }

  /** The key entries of a wallet, oldest first: which fee is in which state (the reconciler's own fields are left out). */
  async holdEntries(userId: string): Promise<Pick<IRequestHold, "key" | "gen" | "state" | "cycle" | "owesLines" | "lined">[]> {
    const wallet = await Wallet.findOne({ userId }).select("+requestHolds").lean();
    return (wallet?.requestHolds ?? []).map(({ key, gen, state, cycle, owesLines, lined }) => ({ key, gen, state, cycle, ...(owesLines ? { owesLines } : {}), ...(lined ? { lined } : {}) }));
  }

  /** Notes that a released entry's refund line is in the history, so it is not looked for again. */
  async markHoldLined(userId: string, key: string, cycle: number): Promise<void> {
    await Wallet.updateOne({ userId, requestHolds: { $elemMatch: { key, state: "released", cycle: cycle === 0 ? { $in: [0, null] } : cycle } } }, { $set: { "requestHolds.$.lined": true } });
  }

  /** True when the history holds a refund line for this request key (`key#cycle`). History is never trimmed. */
  async refundLineExists(userId: string, requestKey: string): Promise<boolean> {
    return !!(await WalletTransaction.exists({ userId, type: "refund", requestKey }));
  }

  /** What the wallet records for this key, whoever wrote it. */
  async holdEntry(userId: string, key: string): Promise<{ key: string; gen: number; state: "held" | "released" | "settled"; cycle?: number } | null> {
    const wallet = await Wallet.findOne({ userId }).select("+requestHolds").lean();
    return wallet?.requestHolds?.find((h) => h.key === key) ?? null;
  }

  /**
   * Takes an energy payment from the driver, at most once for this key, however often and from however many workers it is
   * called. The balance check, the debit and the marker are ONE atomic update (a pipeline update, so the marker can carry the
   * balance the debit left), which means the marker exists exactly when the money moved. `debited`: this call took it.
   * `already`: an earlier call did (the marker says how much, and the balance then); nothing is taken again.
   * `insufficient`: the balance is short and there is no marker; nothing moved.
   * `fenced`: the attempt of this generation had its claim released (see fenceEnergyDebit); nothing moved.
   */
  async debitEnergyOnce(
    userId: string,
    amountPaise: number,
    key: string,
    now: Date,
    gen = 1,
    seen?: number,
  ): Promise<{ status: "debited" | "already"; marker: IEnergyMarker } | { status: "insufficient" } | { status: "fenced" }> {
    const noted = seen ?? (await this.markerSeq(userId));
    const fence = { key, gen: { $gte: gen } };
    const wallet = await this.applyEnergyOnce({ userId, balancePaise: { $gte: amountPaise }, energyFences: { $not: { $elemMatch: fence } } }, -amountPaise, amountPaise, key, now, noted);
    if (wallet) return { status: "debited", marker: { key, amountPaise, balanceAfterPaise: wallet.balancePaise, at: now } };
    const marker = await this.energyMarker(userId, key);
    if (marker) return { status: "already", marker };
    // Stopped by a fence, or too old to be trusted (see IWallet.markerFloor): either way this attempt may not debit.
    return (await Wallet.exists({ userId, $or: [{ energyFences: { $elemMatch: fence } }, { markerFloor: { $gt: noted } }] })) ? { status: "fenced" } : { status: "insufficient" };
  }

  /**
   * Stops every debit for `key` by an attempt of generation `gen` or older, in one atomic update that only applies while no
   * money has moved for the key. False when it already has: the attempt must then be finished, never released.
   */
  async fenceEnergyDebit(userId: string, key: string, gen: number): Promise<boolean> {
    await this.ensure(userId);
    const fences = { $ifNull: ["$energyFences", []] };
    const others = { $filter: { input: fences, as: "f", cond: { $ne: ["$$f.key", key] } } };
    const earlier = { $max: { $map: { input: { $filter: { input: fences, as: "f", cond: { $eq: ["$$f.key", key] } } }, as: "f", in: "$$f.gen" } } };
    const res = await Wallet.updateOne({ userId, "energyMarkers.key": { $ne: key } }, [{ $set: { energyFences: { $concatArrays: [others, [{ key, gen: { $max: [earlier, gen] } }]] } } }], {
      updatePipeline: true,
    });
    return res.matchedCount > 0;
  }

  /** Whether a fence stands against this key for generation `gen`. Fences are removed only once a key's money has moved. */
  async energyDebitFenced(userId: string, key: string, gen: number): Promise<boolean> {
    return !!(await Wallet.exists({ userId, energyFences: { $elemMatch: { key, gen: { $gte: gen } } } }));
  }

  /**
   * Credits an energy payout to the owner, at most once for this key, with its marker in the same atomic update (as above).
   * The owner's wallet is created first if they have none. `credited` or `already`.
   */
  async creditEnergyOnce(userId: string, amountPaise: number, key: string, now: Date, seen?: number): Promise<{ status: "credited" | "already"; marker: IEnergyMarker } | { status: "stale" }> {
    await this.ensure(userId);
    const noted = seen ?? (await this.markerSeq(userId));
    const wallet = await this.applyEnergyOnce({ userId }, amountPaise, amountPaise, key, now, noted);
    if (wallet) return { status: "credited", marker: { key, amountPaise, balanceAfterPaise: wallet.balancePaise, at: now } };
    const marker = await this.energyMarker(userId, key);
    if (marker) return { status: "already", marker };
    if (await Wallet.exists({ userId, markerFloor: { $gt: noted } })) return { status: "stale" };
    throw new Error(`The wallet could not record the energy payout ${key}.`);
  }

  /**
   * The balance change and the marker for `key` in one atomic update, only while no marker for the key exists and no marker
   * settled after `seen` has been dropped (markerFloor). Markers that are settled and older than the retention are dropped in
   * the same update, which raises the floor past them; an unsettled marker is never dropped. Null when the filter does not match.
   */
  private async applyEnergyOnce(filter: Record<string, unknown>, deltaPaise: number, amountPaise: number, key: string, now: Date, seen: number): Promise<IWallet | null> {
    const cutoff = new Date(now.getTime() - MARKER_RETENTION_MS);
    const balanceAfter = { $add: ["$balancePaise", deltaPaise] };
    const markers = { $ifNull: ["$energyMarkers", []] };
    const seq = { $ifNull: ["$markerSeq", 0] };
    const old = { $and: [{ $eq: ["$$m.settled", true] }, { $lt: ["$$m.at", cutoff] }] };
    const numbered = { $gt: ["$$m.settledSeq", 0] };
    // Settled before settlements were numbered: it is given a number now, and dropped by a later write.
    const unnumbered = { $filter: { input: markers, as: "m", cond: { $and: [old, { $not: [numbered] }] } } };
    const kept = { $filter: { input: markers, as: "m", cond: { $not: [{ $and: [old, numbered] }] } } };
    const dropped = { $filter: { input: markers, as: "m", cond: { $and: [old, numbered] } } };
    return await Wallet.findOneAndUpdate(
      { ...filter, "energyMarkers.key": { $ne: key }, $or: [{ markerFloor: null }, { markerFloor: { $lte: seen } }] },
      [
        {
          $set: {
            balancePaise: balanceAfter,
            markerSeq: { $cond: [{ $gt: [{ $size: unnumbered }, 0] }, { $add: [seq, 1] }, seq] },
            markerFloor: { $max: [{ $ifNull: ["$markerFloor", 0] }, { $max: { $map: { input: dropped, as: "m", in: "$$m.settledSeq" } } }] },
            energyMarkers: {
              $concatArrays: [
                { $map: { input: kept, as: "m", in: { $cond: [{ $and: [old, { $not: [numbered] }] }, { $mergeObjects: ["$$m", { settledSeq: { $add: [seq, 1] } }] }, "$$m"] } } },
                [{ key, amountPaise, balanceAfterPaise: balanceAfter, at: now }],
              ],
            },
            updatedAt: now,
          },
        },
      ],
      { returnDocument: "after", updatePipeline: true },
    );
  }

  /** Marks the marker for `key` as settled (its payment or payout is finished), so it may be dropped once old. Repeatable. */
  async settleEnergyMarker(userId: string, key: string): Promise<void> {
    const next = { $add: [{ $ifNull: ["$markerSeq", 0] }, 1] };
    const settle = { $cond: [{ $and: [{ $eq: ["$$m.key", key] }, { $ne: ["$$m.settled", true] }] }, { $mergeObjects: ["$$m", { settled: true, settledSeq: "$markerSeq" }] }, "$$m"] };
    await Wallet.updateOne(
      { userId, "energyMarkers.key": key },
      [
        { $set: { markerSeq: next } },
        {
          $set: {
            energyMarkers: { $map: { input: "$energyMarkers", as: "m", in: settle } },
            energyFences: { $filter: { input: { $ifNull: ["$energyFences", []] }, as: "f", cond: { $ne: ["$$f.key", key] } } },
          },
        },
      ],
      { updatePipeline: true },
    );
  }

  /** What a worker notes before it reads what is owed, and shows when it writes (see IWallet.markerFloor). */
  async markerSeq(userId: string): Promise<number> {
    const wallet = await Wallet.findOne({ userId }).select("+markerSeq").lean();
    return wallet?.markerSeq ?? 0;
  }

  /** The marker for this key, whoever wrote it, or null. */
  async energyMarker(userId: string, key: string): Promise<IEnergyMarker | null> {
    const wallet = await Wallet.findOne({ userId }).select("+energyMarkers").lean();
    return wallet?.energyMarkers?.find((m) => m.key === key) ?? null;
  }

  /** The history line with this type and request key, or null. History is never trimmed. */
  async findLine(userId: string, type: WalletTxnType, requestKey: string): Promise<IWalletTransaction | null> {
    return await WalletTransaction.findOne({ userId, type, requestKey });
  }

  /** Writes a history line for a request key unless it already exists. Returns the line's id either way. */
  async recordOnce(data: Parameters<WalletRepository["record"]>[0] & { requestKey: string }): Promise<string> {
    try {
      return await this.record(data);
    } catch (e) {
      if ((e as { code?: number }).code !== 11000) throw e;
      const line = await WalletTransaction.findOne({ userId: data.userId, type: data.type, requestKey: data.requestKey }, { _id: 1 });
      if (!line) throw e;
      return line._id.toString();
    }
  }

  async credit(userId: string, amountPaise: number): Promise<IWallet> {
    return (await Wallet.findOneAndUpdate({ userId }, { $inc: { balancePaise: amountPaise } }, { upsert: true, returnDocument: "after", setDefaultsOnInsert: true }))!;
  }

  async record(data: {
    userId: string | Types.ObjectId;
    type: WalletTxnType;
    direction: "credit" | "debit";
    amountPaise: number;
    balanceAfterPaise: number;
    note: string;
    bookingId?: Types.ObjectId;
    requestKey?: string;
  }): Promise<string> {
    const created = await WalletTransaction.create(data);
    return created._id.toString();
  }

  async listTransactions(userId: string, limit = 50): Promise<IWalletTransaction[]> {
    return await WalletTransaction.find({ userId }).sort({ createdAt: -1 }).limit(limit);
  }

  /**
   * Every transaction on the platform, newest first, for the admin ledger. `before` is the last row of the previous page
   * (its time and id), so pages do not repeat or skip rows that share a time. Reads one extra row to tell if there is more.
   */
  async listLedger(filter: { type?: WalletTxnType; direction?: "credit" | "debit" }, before: { at: Date; id: Types.ObjectId } | undefined, limit: number): Promise<IWalletTransaction[]> {
    const match: Record<string, unknown> = { ...filter };
    if (before) match.$or = [{ createdAt: { $lt: before.at } }, { createdAt: before.at, _id: { $lt: before.id } }];
    return await WalletTransaction.find(match)
      .sort({ createdAt: -1, _id: -1 })
      .limit(limit + 1);
  }

  /** One page of the admin ledger by number: the `skip` newest rows before it. Same order as listLedger. */
  async listLedgerPage(filter: { type?: WalletTxnType; direction?: "credit" | "debit" }, skip: number, limit: number): Promise<IWalletTransaction[]> {
    return await WalletTransaction.find(filter).sort({ createdAt: -1, _id: -1 }).skip(skip).limit(limit);
  }

  /** How many transactions the admin ledger filter matches, for working out the number of pages. */
  async countLedger(filter: { type?: WalletTxnType; direction?: "credit" | "debit" }): Promise<number> {
    return await WalletTransaction.countDocuments(filter);
  }

  /** Lifetime totals over every transaction on the platform, in paise, by kind. */
  async platformTotalsByType(): Promise<Record<WalletTxnType, number>> {
    const rows = await WalletTransaction.aggregate<{ _id: WalletTxnType; total: number }>([{ $group: { _id: "$type", total: { $sum: "$amountPaise" } } }]);
    const totals: Record<WalletTxnType, number> = { topup: 0, booking: 0, refund: 0, earning: 0, subscription: 0 };
    for (const r of rows) totals[r._id] = r.total;
    return totals;
  }

  /** The balance without creating a wallet. Zero when the driver has never had one. */
  async balanceOf(userId: string): Promise<number> {
    const wallet = await Wallet.findOne({ userId }, { balancePaise: 1 });
    return wallet?.balancePaise ?? 0;
  }

  async listRefunds(userId: string, limit = 50): Promise<IWalletTransaction[]> {
    return await WalletTransaction.find({ userId, type: "refund" }).sort({ createdAt: -1 }).limit(limit);
  }

  /** Lifetime totals over every transaction (not just the latest page), in paise, by kind. */
  async totalsByType(userId: string): Promise<Record<WalletTxnType, number>> {
    const rows = await WalletTransaction.aggregate<{ _id: WalletTxnType; total: number }>([
      { $match: { userId: new Types.ObjectId(userId) } },
      { $group: { _id: "$type", total: { $sum: "$amountPaise" } } },
    ]);
    const totals: Record<WalletTxnType, number> = { topup: 0, booking: 0, refund: 0, earning: 0, subscription: 0 };
    for (const r of rows) totals[r._id] = r.total;
    return totals;
  }
}
