import { randomUUID } from "node:crypto";
import mongoose, { type Model, type QueryFilter, type Types } from "mongoose";
import { ERROR_CODES } from "../../shared/constants/errorCodes.js";
import { STUCK_PAYMENT_MESSAGES, WALLET_MESSAGES } from "../../shared/constants/messages.js";
import { StatusCode } from "../../shared/constants/statusCode.js";
import { AppError } from "../../shared/errors/AppError.js";
import { failureReason, type OnSweepFailure } from "../../shared/utils/sweepFailure.js";
import type { CommissionService } from "../subscription/services/commission.service.js";
import type { WalletService } from "../wallet/services/wallet.service.js";
import { creditLineKey, energyKey, PAYMENT_LEASE_MS, PAYOUT_RETRY_BASE_MS, retryDelay, SWEEP_BATCH } from "./energyPayment.constants.js";
import type { IEnergyPayment, IEnergyPayout } from "./energyPayment.types.js";
import { revisionFilter, revisionOf } from "./paymentRevision.js";

/*
 * The driver's payment for the energy of a finished session, and the owner's payout, for bookings and walk-ins alike
 * (Phase 7a). The design is in PAYMENT-DESIGN.md. In short: one payment per session, so the key is derived from the session
 * (`energy:<id>`); every write is a separate, repeatable step that leaves evidence the next attempt can read; the money
 * moves in two atomic wallet updates that carry their own marker (so "the marker exists" is the same fact as "the money
 * moved"); the session is completed by one update fenced by the attempt's claim token, which in the same update records the
 * payout the owner is owed; and the payout is applied from that durable record, retried by a sweep, step by step.
 */

export type SessionKind = "booking" | "walk_in";
export type Notify = (userId: string, title: string, body: string) => Promise<void>;

/** The part of a booking or a walk-in the engine reads. */
export interface PayableSession {
  _id: Types.ObjectId;
  userId: Types.ObjectId;
  ownerId?: Types.ObjectId;
  stationId: Types.ObjectId;
  status: string;
  stationName: string;
  carLabel: string;
  tariffPaisePerKwh?: number;
  consumedKwh?: number;
  consumedPaise?: number;
  payment?: IEnergyPayment;
  payout?: IEnergyPayout;
}

/** What differs between the two kinds of session, and nothing else. */
export interface SessionAdapter {
  kind: SessionKind;
  model: Model<PayableSession>;
  notFoundMessage: string;
  notAwaitingMessage: string;
  /** What the driver owes for the energy now, in paise, or 0 when nothing is payable. */
  dueOf(s: PayableSession): number;
  /** Pins the amount when the claim is made: the claim is refused if the amount has changed since it was read. */
  amountFilter(duePaise: number): Record<string, unknown>;
  /** What completing the session sets, besides the payment and payout fields. */
  completionSet(s: PayableSession, transactionId: string, duePaise: number, now: Date): Record<string, unknown>;
  /** What the session earns the owner in total, before any commission. */
  grossOf(s: PayableSession, duePaise: number): number;
  /** The energy delivered, and the most the car's battery can hold (the booking's or walk-in's own snapshot). */
  kwhOf(s: PayableSession): number;
  batteryKwhOf(s: PayableSession): number;
  /** What an energy of `kwh` (already rounded to 0.01) sets and what the driver would owe, by the pricing the session was priced with. */
  priceFor(s: PayableSession, kwh: number): { set: Record<string, unknown>; duePaise: number };
  /** What a write-off sets, and what the owner is still paid (the booking fee; nothing for a walk-in). Throws if it cannot be settled. */
  writeOffOf(s: PayableSession, now: Date): { set: Record<string, unknown>; payoutGrossPaise: number };
  debitNote(s: PayableSession): string;
  /** The booking a wallet line belongs to (bookings only). */
  historyId(s: PayableSession): Types.ObjectId | undefined;
  paidNotice(s: PayableSession, duePaise: number): { title: string; body: string };
}

/** The independent write boundaries, in order. `afterStep` (tests) runs after each one has been written. */
/** What the sweep records about a claim it cannot recover; cleared whenever the claim is released or the session completes. */
const RECOVERY_FIELDS = { "payment.recoveryAttempts": "", "payment.nextRecoveryAt": "", "payment.recoverySince": "", "payment.lastRecoveryAt": "", "payment.lastError": "" } as const;

export const PAYMENT_STEPS = ["claimed", "debited", "history", "completed"] as const;
export const PAYOUT_STEPS = ["commission_record", "payout_decided", "owner_credited", "owner_history", "commission_settled", "payout_done", "markers_settled"] as const;
export type PaymentStep = (typeof PAYMENT_STEPS)[number] | (typeof PAYOUT_STEPS)[number];

export interface EnergyPaymentOptions {
  leaseMs?: number;
  now?: () => Date;
  /** For tests only: called after each write boundary. Throwing here is a crash at that point. */
  afterStep?: (step: PaymentStep, sessionId: string) => void | Promise<void>;
}

/** The queries here use dotted paths into the payment and payout sub-documents, which the typed filter does not know. */
const filter = (f: Record<string, unknown>): QueryFilter<PayableSession> => f as unknown as QueryFilter<PayableSession>;
const conflict = (message: string) => new AppError(message, StatusCode.CONFLICT, ERROR_CODES.VALIDATION);
const amountChanged = () => new AppError(STUCK_PAYMENT_MESSAGES.AMOUNT_CHANGED, StatusCode.CONFLICT, ERROR_CODES.AMOUNT_CHANGED);

type CarryOut = { kind: "completed"; session: PayableSession } | { kind: "insufficient" } | { kind: "lost" };

export class EnergyPaymentService {
  private readonly _leaseMs: number;
  private readonly _now: () => Date;

  constructor(
    private readonly _adapters: SessionAdapter[],
    private readonly _wallet: WalletService,
    private readonly _commission: CommissionService,
    private readonly _notify: Notify,
    private readonly _options: EnergyPaymentOptions = {},
  ) {
    this._leaseMs = _options.leaseMs ?? PAYMENT_LEASE_MS;
    this._now = _options.now ?? (() => new Date());
  }

  /** Where the next pass over unsettled markers starts, per kind of session. */
  private readonly _markerCursor = new Map<SessionKind, Types.ObjectId>();

  private adapter(kind: SessionKind): SessionAdapter {
    const a = this._adapters.find((x) => x.kind === kind);
    if (!a) throw new Error(`No payable session adapter for ${kind}.`);
    return a;
  }
  private async step(step: PaymentStep, sessionId: Types.ObjectId): Promise<void> {
    await this._options.afterStep?.(step, sessionId.toString());
  }

  /* ---------------------------------------------------------------- the driver pays */

  /**
   * The driver pays for the energy. Answers exactly as before: the completed session; 404 for a session that is not theirs;
   * 409 when it is not awaiting payment (also for a repeat after it was paid, and for a request that arrives while another
   * attempt holds the session); 400 INSUFFICIENT_BALANCE with nothing taken. A request that finds an attempt that died
   * (its claim older than the lease) takes it over and finishes it, without debiting again if the money already moved.
   */
  async pay(kind: SessionKind, userId: string, id: string, expectedAmountPaise?: number): Promise<PayableSession> {
    const a = this.adapter(kind);
    const session = mongoose.isValidObjectId(id) ? await a.model.findOne(filter({ _id: id, userId })) : null;
    if (!session) throw new AppError(a.notFoundMessage, StatusCode.NOT_FOUND, ERROR_CODES.NOT_FOUND);
    if (session.status !== "awaiting_payment" || a.dueOf(session) <= 0) throw conflict(a.notAwaitingMessage);

    // The driver confirms the amount they were shown. A different amount takes nothing and changes nothing.
    if (expectedAmountPaise !== undefined && expectedAmountPaise !== a.dueOf(session)) throw amountChanged();

    const claim = await this.claim(a, session);
    if (!claim) {
      // The claim is pinned to the amount and payment revision read above. If an owner correction got in between, say so.
      const now = await a.model.findOne(filter({ _id: session._id }));
      if (now && now.status === "awaiting_payment" && a.dueOf(now) > 0 && (a.dueOf(now) !== a.dueOf(session) || revisionOf(now.payment) !== revisionOf(session.payment))) throw amountChanged();
      throw conflict(a.notAwaitingMessage);
    }
    const result = await this.carryOut(a, claim.session, claim.token, claim.seen);
    if (result.kind === "insufficient") throw new AppError(WALLET_MESSAGES.INSUFFICIENT, StatusCode.BAD_REQUEST, ERROR_CODES.INSUFFICIENT_BALANCE);
    if (result.kind === "lost") throw conflict(a.notAwaitingMessage);
    await this.afterCompleted(a, result.session);
    return result.session;
  }

  /**
   * S1: one attempt at a time holds the session. A conditional update that only matches a session that is awaiting payment
   * and either has no attempt (also every session from before attempts existed), has a released one, or has one older than
   * the lease. The amount is frozen in the claim, and the claim is refused if the amount on the session is not the one read.
   */
  private async claim(a: SessionAdapter, session: PayableSession, bySweep = false): Promise<{ session: PayableSession; token: string; seen: number } | null> {
    const due = a.dueOf(session);
    if (due <= 0) return null;
    const now = this._now();
    const token = randomUUID();
    // Noted before the claim, which is the read that says the session is unpaid: whatever settles it later is numbered higher.
    const seen = await this._wallet.markerSeq(session.userId.toString());
    const claimed = await a.model.findOneAndUpdate(
      filter({
        _id: session._id,
        status: "awaiting_payment",
        ...a.amountFilter(due),
        $and: [
          { $or: [{ "payment.state": { $exists: false } }, { "payment.state": "due" }, { "payment.state": "processing", "payment.claimedAt": { $lt: new Date(now.getTime() - this._leaseMs) } }] },
          revisionFilter(session.payment),
        ],
      }),
      {
        $set: { "payment.state": "processing", "payment.key": energyKey(session._id.toString()), "payment.claimToken": token, "payment.claimedAt": now, "payment.amountPaise": due },
        $inc: { "payment.gen": 1 },
        // A new attempt by the driver starts clean, so it can be recovered at once if it dies; the sweep's own takeover keeps what it recorded.
        ...(bySweep ? {} : { $unset: RECOVERY_FIELDS }),
      },
      { returnDocument: "after" },
    );
    return claimed ? { session: claimed, token, seen } : null;
  }

  /**
   * Gives up a claim that moved no money. The wallet is told first that this attempt, and any older one, may no longer debit:
   * an attempt that is stalled, not dead, could otherwise wake up and take money after the session was corrected or written
   * off. False when nothing was released: the money has moved (the sweep completes it), or someone else holds the claim now.
   */
  private async releaseClaim(a: SessionAdapter, session: PayableSession, token: string): Promise<boolean> {
    const fenced = await this._wallet.fenceEnergyDebit(session.userId.toString(), energyKey(session._id.toString()), session.payment?.gen ?? 0);
    if (!fenced) return false;
    const res = await a.model.updateOne(filter({ _id: session._id, "payment.state": "processing", "payment.claimToken": token }), {
      $set: { "payment.state": "due" },
      $unset: { "payment.claimToken": "", "payment.claimedAt": "", ...RECOVERY_FIELDS },
    });
    return res.modifiedCount > 0;
  }

  /** S2 to S4, for the claim the caller holds. Each step is repeatable: a later attempt that finds the marker does not debit again. */
  private async carryOut(a: SessionAdapter, session: PayableSession, token: string, seen: number): Promise<CarryOut> {
    await this.step("claimed", session._id);
    const key = energyKey(session._id.toString());
    const due = session.payment?.amountPaise ?? a.dueOf(session);
    const userId = session.userId.toString();

    // S2: the balance check, the debit and the marker, in one atomic wallet update.
    const debit = await this._wallet.debitEnergyOnce(userId, due, key, this._now(), session.payment?.gen ?? 0, seen);
    // This attempt's claim was released, or it stalled so long that the session has since been finished: it takes nothing.
    if (debit.status === "fenced") return { kind: "lost" };
    if (debit.status === "insufficient") {
      await this.releaseClaim(a, session, token);
      return { kind: "insufficient" };
    }
    await this.step("debited", session._id);
    if (debit.marker.amountPaise !== due) throw new Error(`The marker for ${key} is for ${debit.marker.amountPaise} paise, not the ${due} paise this attempt is for.`);

    // S3: the driver's history line, once. A later attempt writes it if this one died before it.
    const transactionId = await this._wallet.recordEnergyDebit(userId, debit.marker, key, a.debitNote(session), a.historyId(session));
    await this.step("history", session._id);

    // S4: complete, fenced by the claim token. The payout the owner is owed is recorded in this same update.
    const done = await this.complete(a, session, token, transactionId, due);
    if (done) {
      await this.step("completed", session._id);
      return { kind: "completed", session: done };
    }
    // The claim was lost (an attempt that took it over, or a stale holder's). The money has moved, so someone must finish the
    // session: if this attempt is the one that took it and nobody holds the session now, it takes it again and finishes.
    const current = await a.model.findOne(filter({ _id: session._id }));
    if (current && current.status === "awaiting_payment") {
      const again = await this.claim(a, current);
      if (again) {
        const finished = await this.complete(a, again.session, again.token, transactionId, due);
        if (finished) {
          await this.step("completed", session._id);
          return { kind: "completed", session: finished };
        }
      }
    }
    return { kind: "lost" };
  }

  private async complete(a: SessionAdapter, session: PayableSession, token: string, transactionId: string, due: number): Promise<PayableSession | null> {
    const now = this._now();
    return await a.model.findOneAndUpdate(
      filter({ _id: session._id, status: "awaiting_payment", "payment.state": "processing", "payment.claimToken": token }),
      {
        $set: {
          ...a.completionSet(session, transactionId, due, now),
          "payment.state": "paid",
          payout: { state: "pending", grossPaise: a.grossOf(session, due), attempts: 0, nextAttemptAt: new Date(now.getTime() + PAYOUT_RETRY_BASE_MS) },
        },
        $unset: RECOVERY_FIELDS,
      },
      { returnDocument: "after" },
    );
  }

  /** After a session was completed by this call: apply the payout now (the sweep retries it if that fails), and tell the owner. */
  private async afterCompleted(a: SessionAdapter, session: PayableSession): Promise<void> {
    await this.runPayout(a.kind, session._id.toString()).catch(() => undefined);
    if (session.ownerId) {
      const notice = a.paidNotice(session, session.payment?.amountPaise ?? a.dueOf(session));
      await this._notify(session.ownerId.toString(), notice.title, notice.body).catch(() => undefined);
    }
  }

  /* ---------------------------------------------------------------- the owner is paid */

  /**
   * Applies the owner's payout for a completed session from its durable record, one repeatable step at a time. Safe to call
   * any number of times and from any number of workers: the commission record is unique per session; the credit and its
   * marker are one atomic wallet update; the history line is written once; and what the owner is credited is decided once,
   * stored, and never decided again. Where the commission record is concerned it resumes from the record and the wallet's marker,
   * never from "a record already exists" (which says nothing about whether the owner was credited). Throws on a failure,
   * leaving the payout pending for the sweep.
   */
  async runPayout(kind: SessionKind, id: string): Promise<"done" | "nothing_owed"> {
    const a = this.adapter(kind);
    const found = await a.model.findOne(filter({ _id: id }));
    if (!found?.payout || found.payout.state !== "pending") return "nothing_owed";
    // The owner's wallet number first, then the read that says the payout is still owed (see IWallet.markerFloor).
    const seen = found.ownerId ? await this._wallet.markerSeq(found.ownerId.toString()) : 0;
    const session = await a.model.findOne(filter({ _id: id }));
    if (!session?.payout || session.payout.state !== "pending") return "nothing_owed";
    const gross = session.payout.grossPaise;
    const key = energyKey(id);
    const ownerId = session.ownerId?.toString();

    if (!ownerId || gross <= 0) {
      await this.finishPayout(a, session);
      return "done";
    }

    // Decide once what the owner is credited (the commission record, if the owner is on the commission plan, is part of it).
    let net = session.payout.netPaise;
    let recordId = session.payout.commissionRecordId;
    if (net === undefined) {
      const decision = await this._commission.decideFor({ _id: session._id, ownerId: session.ownerId, stationId: session.stationId, userId: session.userId, sessionKind: kind }, gross);
      await this.step("commission_record", session._id);
      const stored = await a.model.findOneAndUpdate(
        filter({ _id: session._id, "payout.state": "pending", "payout.netPaise": { $exists: false } }),
        { $set: { "payout.netPaise": decision.netPaise, ...(decision.record ? { "payout.commissionRecordId": decision.record._id } : {}) } },
        { returnDocument: "after" },
      );
      // Another worker decided first: theirs stands.
      const current = stored ?? (await a.model.findOne(filter({ _id: session._id })));
      net = current?.payout?.netPaise;
      recordId = current?.payout?.commissionRecordId;
      if (net === undefined) throw new Error(`The payout for ${id} has no decided amount.`);
      await this.step("payout_decided", session._id);
    }

    let creditTransactionId: string | null = null;
    if (net > 0) {
      const credit = await this._wallet.creditEnergyOnce(ownerId, net, key, this._now(), seen);
      if (credit.status === "stale") {
        // Another worker finished this payout and its marker may be gone: nothing is credited, written or settled again.
        if (!(await a.model.exists(filter({ _id: session._id, "payout.state": "pending" })))) return "nothing_owed";
        throw new Error(`The payout for ${id} is still owed but this attempt is too old to make it; it will be tried again.`);
      }
      await this.step("owner_credited", session._id);
      const record = recordId ? await this._commission.findFor(session._id) : null;
      const note = record ? `${WALLET_MESSAGES.EARNING_NOTE} (after ${record.commissionPercent}% platform commission)` : WALLET_MESSAGES.EARNING_NOTE;
      creditTransactionId = await this._wallet.recordEnergyCredit(ownerId, credit.marker, key, note, a.historyId(session));
      await this.step("owner_history", session._id);
    }
    // The commission is retained once the owner's net is in their wallet. Repeating this changes nothing.
    if (recordId) await this._commission.markCredited(recordId, creditTransactionId);
    await this.step("commission_settled", session._id);

    await this.finishPayout(a, session);
    return "done";
  }

  /**
   * The payout is complete: record that first, durably, and only then let its wallet markers be dropped. The order matters. A
   * payout that is still `pending` is re-applied from its stored net, and the owner's marker is what stops that credit from being
   * applied twice, so the marker must outlive every moment at which the payout can still be re-run. `done` is that moment's end.
   * A crash after `done` and before the markers are settled leaves them unsettled (never prunable), flagged on the session
   * so the sweep settles them: a leak of two small entries, never a repeated credit or debit.
   */
  private async finishPayout(a: SessionAdapter, session: PayableSession): Promise<void> {
    await a.model.updateOne(filter({ _id: session._id, "payout.state": "pending" }), {
      $set: { "payout.state": "done", "payout.settleMarkers": true },
      $unset: { "payout.lastAttemptAt": "", "payout.lastError": "" },
    });
    await this.step("payout_done", session._id);
    await this.settleMarkers(a, session);
    await this.step("markers_settled", session._id);
  }

  /** Settles the driver's and the owner's markers for a session whose payout is done, then clears the flag. Repeatable. */
  private async settleMarkers(a: SessionAdapter, session: PayableSession): Promise<void> {
    const key = energyKey(session._id.toString());
    await this._wallet.settleEnergyMarker(session.userId.toString(), key);
    if (session.ownerId) await this._wallet.settleEnergyMarker(session.ownerId.toString(), creditLineKey(key));
    await a.model.updateOne(filter({ _id: session._id, "payout.state": "done" }), { $unset: { "payout.settleMarkers": "" } });
  }

  /* ---------------------------------------------------------------- the sweep */

  /**
   * Finishes what crashes left, for both kinds of session. Safe to run at any time, repeatedly, and from several workers.
   *  - An attempt that holds a session past the lease: if the wallet shows the money moved, it is taken over and completed
   *    (nothing is debited again); if not, the claim is released, so the driver can pay again. The sweep never takes money.
   *  - A payout that is pending and due for a try: applied (and its next try pushed out first, so workers do not pile on one).
   * It never cancels a session, changes an amount, or writes anything off.
   */
  async sweep(onFailure?: OnSweepFailure): Promise<{ resumed: number; released: number; payouts: number; failed: number }> {
    const totals = { resumed: 0, released: 0, payouts: 0, failed: 0 };
    for (const a of this._adapters) {
      const now = this._now();
      // Never-tried claims sort first (no nextRecoveryAt), so ones that keep failing can never crowd a new one out of the batch.
      const stale = await a.model
        .find(
          filter({
            status: "awaiting_payment",
            "payment.state": "processing",
            "payment.claimedAt": { $lt: new Date(now.getTime() - this._leaseMs) },
            $or: [{ "payment.nextRecoveryAt": null }, { "payment.nextRecoveryAt": { $lte: now } }],
          }),
        )
        .sort({ "payment.nextRecoveryAt": 1, "payment.claimedAt": 1 })
        .limit(SWEEP_BATCH);
      for (const s of stale) {
        const attempts = (s.payment?.recoveryAttempts ?? 0) + 1;
        try {
          // Before trying: push the next try out. Only one worker gets this attempt, and a failure of any kind, or a death,
          // leaves the claim waiting its turn. It touches neither the token nor the generation that fence the claim.
          const leased = await a.model.updateOne(
            filter({ _id: s._id, "payment.state": "processing", "payment.claimToken": s.payment?.claimToken ?? null, "payment.nextRecoveryAt": s.payment?.nextRecoveryAt ?? null }),
            {
              $set: { "payment.recoveryAttempts": attempts, "payment.nextRecoveryAt": new Date(now.getTime() + retryDelay(attempts)), "payment.lastRecoveryAt": now },
              $min: { "payment.recoverySince": s.payment?.claimedAt ?? now },
            },
          );
          if (leased.modifiedCount === 0) continue;
          const key = energyKey(s._id.toString());
          if (await this._wallet.energyDebitExists(s.userId.toString(), key)) {
            const claim = await this.claim(a, s, true);
            if (!claim) continue;
            const result = await this.carryOut(a, claim.session, claim.token, claim.seen);
            if (result.kind === "completed") {
              await this.afterCompleted(a, result.session);
              totals.resumed++;
            }
          } else {
            const token = s.payment?.claimToken;
            if (!token) continue;
            // A takeover since the read has a new token and a newer generation: neither is touched.
            if (await this.releaseClaim(a, s, token)) totals.released++;
          }
        } catch (e) {
          totals.failed++;
          const reason = failureReason(e);
          await a.model.updateOne(filter({ _id: s._id, "payment.state": "processing" }), { $set: { "payment.lastError": reason } }).catch(() => undefined);
          onFailure?.({ entity: a.kind, id: s._id.toString(), obligation: "payment_claim", attempts, reason });
        }
      }

      // Payouts that are done whose markers a crash left unsettled. A cursor moves through them (kept in memory only), so
      // ones that keep failing do not fill every pass; it wraps round at the end and starts over after a restart.
      const after = this._markerCursor.get(a.kind);
      const unsettled = await a.model
        .find(filter({ "payout.state": "done", "payout.settleMarkers": true, ...(after ? { _id: { $gt: after } } : {}) }))
        .sort({ _id: 1 })
        .limit(SWEEP_BATCH);
      if (unsettled.length === SWEEP_BATCH) this._markerCursor.set(a.kind, unsettled[unsettled.length - 1]!._id);
      else this._markerCursor.delete(a.kind);
      for (const s of unsettled) {
        try {
          await this.settleMarkers(a, s);
        } catch (e) {
          totals.failed++;
          onFailure?.({ entity: a.kind, id: s._id.toString(), obligation: "wallet_marker", attempts: 0, reason: failureReason(e) });
        }
      }

      const owed = await a.model
        .find(filter({ "payout.state": "pending", "payout.nextAttemptAt": { $lte: now } }))
        .sort({ "payout.nextAttemptAt": 1, _id: 1 })
        .limit(SWEEP_BATCH);
      for (const s of owed) {
        try {
          const attempts = (s.payout?.attempts ?? 0) + 1;
          const wait = retryDelay(attempts);
          const leased = await a.model.findOneAndUpdate(
            filter({ _id: s._id, "payout.state": "pending", "payout.nextAttemptAt": { $lte: now } }),
            { $set: { "payout.attempts": attempts, "payout.nextAttemptAt": new Date(now.getTime() + wait) } },
            { returnDocument: "after" },
          );
          if (!leased) continue;
          if ((await this.runPayout(a.kind, s._id.toString())) === "done") totals.payouts++;
        } catch (e) {
          totals.failed++;
          const reason = failureReason(e);
          // It stays pending; only the record of the failure is added.
          await a.model.updateOne(filter({ _id: s._id, "payout.state": "pending" }), { $set: { "payout.lastAttemptAt": now, "payout.lastError": reason } }).catch(() => undefined);
          onFailure?.({ entity: a.kind, id: s._id.toString(), obligation: "owner_payout", attempts: (s.payout?.attempts ?? 0) + 1, reason });
        }
      }
    }
    return totals;
  }
}
