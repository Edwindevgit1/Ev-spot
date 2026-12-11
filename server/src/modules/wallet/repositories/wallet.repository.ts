import { Wallet, WalletTransaction, type IEnergyMarker, type IWallet, type IWalletTransaction, type WalletTxnType } from "../models/wallet.model.js";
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
  async holdForRequest(userId: string, amountPaise: number, key: string, gen: number): Promise<{ status: "held" | "already_held" | "settled" | "fenced" | "insufficient"; wallet?: IWallet }> {
    const take = await Wallet.findOneAndUpdate(
      { userId, balancePaise: { $gte: amountPaise }, "requestHolds.key": { $ne: key } },
      { $inc: { balancePaise: -amountPaise }, $push: { requestHolds: { key, gen, state: "held", cycle: 0 } } },
      { returnDocument: "after" },
    );
    if (take) return { status: "held", wallet: take };
    const adopted = await Wallet.findOneAndUpdate(
      { userId, requestHolds: { $elemMatch: { key, gen: { $lt: gen }, state: "held" } } },
      { $set: { "requestHolds.$.gen": gen } },
      { returnDocument: "after" },
    );
    if (adopted) return { status: "already_held", wallet: adopted };
    const retaken = await Wallet.findOneAndUpdate(
      { userId, balancePaise: { $gte: amountPaise }, requestHolds: { $elemMatch: { key, gen: { $lt: gen }, state: "released" } } },
      { $inc: { balancePaise: -amountPaise, "requestHolds.$.cycle": 1 }, $set: { "requestHolds.$.gen": gen, "requestHolds.$.state": "held" } },
      { returnDocument: "after" },
    );
    if (retaken) return { status: "held", wallet: retaken };
    const entry = await this.holdEntry(userId, key);
    if (!entry) return { status: "insufficient" };
    if (entry.gen > gen || (entry.gen === gen && entry.state === "released")) return { status: "fenced" };
    if (entry.state === "settled") return { status: "settled" };
    return { status: entry.gen === gen ? "already_held" : "insufficient" };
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
   * Credits a booking fee that has no entry any more (it was pruned) and has no refund line either, and writes the evidence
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

  /** The key entries of a wallet, oldest first. */
  async holdEntries(userId: string): Promise<{ key: string; gen: number; state: "held" | "released" | "settled"; cycle?: number }[]> {
    const wallet = await Wallet.findOne({ userId }).select("+requestHolds").lean();
    return wallet?.requestHolds ?? [];
  }

  /** Drops entries, each only while it is still in the state the caller saw. */
  async dropHolds(userId: string, entries: { key: string; state: "settled" | "released"; cycle?: number }[]): Promise<void> {
    if (entries.length === 0) return;
    await Wallet.updateOne({ userId }, { $pull: { requestHolds: { $or: entries.map((e) => ({ key: e.key, state: e.state, cycle: (e.cycle ?? 0) === 0 ? { $in: [0, null] } : e.cycle })) } } });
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
   */
  async debitEnergyOnce(userId: string, amountPaise: number, key: string, now: Date): Promise<{ status: "debited" | "already"; marker: IEnergyMarker } | { status: "insufficient" }> {
    const wallet = await this.applyEnergyOnce({ userId, balancePaise: { $gte: amountPaise } }, -amountPaise, amountPaise, key, now);
    if (wallet) return { status: "debited", marker: { key, amountPaise, balanceAfterPaise: wallet.balancePaise, at: now } };
    const marker = await this.energyMarker(userId, key);
    return marker ? { status: "already", marker } : { status: "insufficient" };
  }

  /**
   * Credits an energy payout to the owner, at most once for this key, with its marker in the same atomic update (as above).
   * The owner's wallet is created first if they have none. `credited` or `already`.
   */
  async creditEnergyOnce(userId: string, amountPaise: number, key: string, now: Date): Promise<{ status: "credited" | "already"; marker: IEnergyMarker }> {
    await this.ensure(userId);
    const wallet = await this.applyEnergyOnce({ userId }, amountPaise, amountPaise, key, now);
    if (wallet) return { status: "credited", marker: { key, amountPaise, balanceAfterPaise: wallet.balancePaise, at: now } };
    const marker = await this.energyMarker(userId, key);
    if (!marker) throw new Error(`The wallet could not record the energy payout ${key}.`);
    return { status: "already", marker };
  }

  /** The balance change and the marker for `key` in one atomic update, only while no marker for the key exists. Markers that are settled and older than the retention are dropped in the same update; an unsettled marker is never dropped. Null when the filter does not match. */
  private async applyEnergyOnce(filter: Record<string, unknown>, deltaPaise: number, amountPaise: number, key: string, now: Date): Promise<IWallet | null> {
    const cutoff = new Date(now.getTime() - MARKER_RETENTION_MS);
    const balanceAfter = { $add: ["$balancePaise", deltaPaise] };
    return await Wallet.findOneAndUpdate(
      { ...filter, "energyMarkers.key": { $ne: key } },
      [
        {
          $set: {
            balancePaise: balanceAfter,
            energyMarkers: {
              $concatArrays: [
                { $filter: { input: { $ifNull: ["$energyMarkers", []] }, as: "m", cond: { $or: [{ $ne: ["$$m.settled", true] }, { $gte: ["$$m.at", cutoff] }] } } },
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
    await Wallet.updateOne({ userId, "energyMarkers.key": key }, { $set: { "energyMarkers.$.settled": true } });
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
