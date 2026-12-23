import mongoose from "mongoose";
import { BOOKING_FEE_PAISE } from "../constants/booking.constants";
import type { BookingRepository } from "../repositories/booking.repository";
import type { BookingRequestRepository } from "../repositories/bookingRequest.repository";
import type { IRequestHold } from "../../../interfaces/core/money";
import type { IWalletLedger } from "../../../interfaces/core/money";
import { retryDelay } from "../../payment/energyPayment.constants";
import type { ILogger } from "../../../shared/utils/logger";
import { failureReason, logSweepFailure } from "../../../shared/utils/sweepFailure";

/** How long after it was taken an unsettled booking fee may be looked at. Age alone never returns it: see resolve. */
export const HOLD_ABANDONED_AFTER_MS = 10 * 60_000;
/** How long a reconciler owns a request it took over. */
const CLAIM_LEASE_MS = 60_000;

export type HoldOutcome = "released" | "settled" | "skipped";

/**
 * Booking fees taken for a request that never finished (the server died, or could not say what happened). On a timer: each
 * one old enough is either settled, because its booking exists, or returned, after making sure no booking can ever be saved
 * for it. Safe with client retries and with other servers running it: every step is a conditional update, and can be
 * repeated after a crash. See PAYMENT-DESIGN.md, "Booking creation fee: crash safety".
 */
export class HoldReconciler {
  private _timer: NodeJS.Timeout | null = null;
  private _running = false;

  constructor(
    private readonly _bookings: BookingRepository,
    private readonly _requests: BookingRequestRepository,
    private readonly _wallet: IWalletLedger,
    private readonly _log: ILogger,
    private readonly _intervalMs: number,
    private readonly _now: () => Date = () => new Date(),
    /** Whether every booking that could hold a fee is known to be here (see ImportGate). */
    private readonly _ready: () => Promise<boolean> = async () => true,
  ) {}

  start(): void {
    if (this._timer || this._intervalMs <= 0) return;
    this._timer = setInterval(() => void this.runOnce(), this._intervalMs);
    this._timer.unref();
  }

  stop(): void {
    if (this._timer) clearInterval(this._timer);
    this._timer = null;
  }

  /** One pass. Never throws. Returns false when a pass was already running. */
  async runOnce(): Promise<boolean> {
    if (this._running) return false;
    this._running = true;
    try {
      const totals = await this.sweep();
      if (totals.released || totals.settled || totals.failed) this._log.warn("Abandoned booking fees reconciled", totals);
    } catch (e) {
      this._log.error("Booking fee reconciliation failed", e);
    } finally {
      this._running = false;
    }
    return true;
  }

  /** No batch limit, so ones that keep failing cannot keep others waiting; each failure backs off on its own. */
  async sweep(): Promise<{ released: number; settled: number; failed: number }> {
    const totals = { released: 0, settled: 0, failed: 0 };
    if (!(await this._ready())) return totals;
    const cutoff = new Date(this._now().getTime() - HOLD_ABANDONED_AFTER_MS);
    // From the wallet in this process this is a cursor; over the network, the whole answer.
    for await (const wallet of await this._wallet.dueHolds(cutoff, this._now())) {
      const userId = wallet.userId.toString();
      for (const hold of wallet.requestHolds ?? []) {
        const abandoned = hold.state === "held" && !!hold.at && hold.at <= cutoff;
        if ((!abandoned && !hold.owesLines) || (hold.retryAt && hold.retryAt > this._now())) continue;
        try {
          const outcome = hold.owesLines ? await this.finishLines(userId, hold) : await this.resolve(userId, hold);
          if (outcome !== "skipped") totals[outcome]++;
        } catch (e) {
          totals.failed++;
          const attempts = (hold.attempts ?? 0) + 1;
          const reason = failureReason(e);
          await this._wallet.deferHold(userId, hold.key, attempts, new Date(this._now().getTime() + retryDelay(attempts)), reason).catch(() => undefined);
          logSweepFailure(this._log, { entity: "booking", id: hold.bookingId?.toString() ?? userId, obligation: "booking_fee_hold", attempts, reason });
        }
      }
    }
    return totals;
  }

  /** The fee is back already; a crash left its history unwritten. */
  private async finishLines(userId: string, hold: IRequestHold): Promise<HoldOutcome> {
    await this._wallet.writeAbandonedLines(userId, BOOKING_FEE_PAISE, hold.key, hold.cycle ?? 0, hold.bookingId);
    return "released";
  }

  private async resolve(userId: string, hold: IRequestHold): Promise<HoldOutcome> {
    const now = this._now();
    const record = await this._requests.find(userId, hold.key);
    // A live creation claim: its owner may be saving the booking right now.
    if (record?.state === "processing" && record.leaseUntil > now) return "skipped";

    // Every id a booking for this fee could have been saved under.
    const ids = [...new Set([record?.bookingId, hold.bookingId].filter(Boolean).map(String))];
    if (await this.bookingExists(userId, hold.key, ids)) return await this.settle(userId, hold, record?.gen);

    // Take the request over, so no retry and no other reconciler acts on it while this one does.
    const gen = Math.max(record?.gen ?? 0, hold.gen) + 1;
    if (record && record.state !== "closed") {
      if (!(await this._requests.takeOver(record._id as mongoose.Types.ObjectId, record.gen, gen, now, CLAIM_LEASE_MS))) return "skipped";
    } else if (!record) {
      const bookingId = hold.bookingId ?? new mongoose.Types.ObjectId();
      if (!(await this._requests.claimExpired(userId, hold.key, bookingId, gen, now, CLAIM_LEASE_MS))) return "skipped";
    }
    // From here the old worker can neither settle the fee nor give it back.
    if (!(await this._wallet.adoptHold(userId, hold.key, gen))) return "skipped";

    // Fence, then look once more: after this no booking can appear under any of these ids.
    for (const id of ids) {
      if ((await this._bookings.fenceId(id, now)) === "booking") return await this.settle(userId, hold, gen);
    }
    if (await this.bookingExists(userId, hold.key, ids)) return await this.settle(userId, hold, gen);

    // Closed before the money moves. A record already closed means an earlier pass got this far and stopped.
    if (record?.state !== "closed" && !(await this._requests.seal(userId, hold.key, gen, now))) return "skipped";
    if (!(await this._wallet.releaseAbandonedHold(userId, BOOKING_FEE_PAISE, hold.key, gen))) return "skipped";
    await this._wallet.writeAbandonedLines(userId, BOOKING_FEE_PAISE, hold.key, hold.cycle ?? 0, hold.bookingId);
    return "released";
  }

  private async bookingExists(userId: string, key: string, ids: string[]): Promise<boolean> {
    for (const id of ids) {
      if ((await this._bookings.stateOfId(id)) === "booking") return true;
    }
    return !!(await this._bookings.findByClientRequestId(userId, key));
  }

  /** The booking exists, so the fee stays with it: whatever its state, its own closure rules decide any refund. */
  private async settle(userId: string, hold: IRequestHold, recordGen = 0): Promise<HoldOutcome> {
    const gen = Math.max(recordGen, hold.gen);
    await this._wallet.recordFeeTaken(userId, BOOKING_FEE_PAISE, hold.key, hold.cycle ?? 0, hold.bookingId);
    const settled = await this._wallet.settleRequest(userId, hold.key, gen);
    await this._requests.complete(userId, hold.key, gen);
    return settled ? "settled" : "skipped";
  }
}
