import { Injectable } from "@nestjs/common";
import { ConfigService } from "@nestjs/config";
import { ObjectId } from "bson";
import { type IRequestHold, WalletClient } from "../clients/wallet/wallet.client";
import type { AllConfigType } from "../config/config.type";
import { retryDelay } from "../energy-payments/energy-payment.constants";
import { ImportGateService } from "../legacy-import/import-gate.service";
import { logSweepFailure } from "../sweeps/sweep-failure";
import { SweepTimer } from "../sweeps/sweep-timer";
import { failureReason } from "../utils/failure-reason";
import { BOOKING_FEE_PAISE } from "./booking.constants";
import { BookingRequestRepository } from "./infrastructure/persistence/booking-request.repository";
import { BookingRepository } from "./infrastructure/persistence/booking.repository";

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
@Injectable()
export class HoldReconcilerService extends SweepTimer {
  constructor(
    private readonly bookingRepository: BookingRepository,
    private readonly bookingRequestRepository: BookingRequestRepository,
    private readonly walletClient: WalletClient,
    /** Whether every booking that could hold a fee is known to be here. */
    private readonly importGateService: ImportGateService,
    configService: ConfigService<AllConfigType>,
  ) {
    super(configService, "Booking fee reconciliation failed");
  }

  /** The clock, which the tests move on. */
  protected now(): Date {
    return new Date();
  }

  protected async pass(): Promise<void> {
    const totals = await this.sweep();
    if (totals.released || totals.settled || totals.failed) this.logger.warn("Abandoned booking fees reconciled", totals);
  }

  /** No batch limit, so ones that keep failing cannot keep others waiting; each failure backs off on its own. */
  async sweep(): Promise<{ released: number; settled: number; failed: number }> {
    const totals = { released: 0, settled: 0, failed: 0 };
    if (!(await this.importGateService.isReady())) return totals;
    const cutoff = new Date(this.now().getTime() - HOLD_ABANDONED_AFTER_MS);
    for await (const wallet of await this.walletClient.dueHolds(cutoff, this.now())) {
      const userId = wallet.userId.toString();
      for (const hold of wallet.requestHolds ?? []) {
        const abandoned = hold.state === "held" && !!hold.at && hold.at <= cutoff;
        if ((!abandoned && !hold.owesLines) || (hold.retryAt && hold.retryAt > this.now())) continue;
        try {
          const outcome = hold.owesLines ? await this.finishLines(userId, hold) : await this.resolve(userId, hold);
          if (outcome !== "skipped") totals[outcome]++;
        } catch (e) {
          totals.failed++;
          const attempts = (hold.attempts ?? 0) + 1;
          const reason = failureReason(e);
          await this.walletClient.deferHold(userId, hold.key, attempts, new Date(this.now().getTime() + retryDelay(attempts)), reason).catch(() => undefined);
          logSweepFailure(this.logger, { entity: "booking", id: hold.bookingId?.toString() ?? userId, obligation: "booking_fee_hold", attempts, reason });
        }
      }
    }
    return totals;
  }

  /** The fee is back already; a crash left its history unwritten. */
  private async finishLines(userId: string, hold: IRequestHold): Promise<HoldOutcome> {
    await this.walletClient.writeAbandonedLines(userId, BOOKING_FEE_PAISE, hold.key, hold.cycle ?? 0, hold.bookingId);
    return "released";
  }

  private async resolve(userId: string, hold: IRequestHold): Promise<HoldOutcome> {
    const now = this.now();
    const record = await this.bookingRequestRepository.find(userId, hold.key);
    // A live creation claim: its owner may be saving the booking right now.
    if (record?.state === "processing" && record.leaseUntil > now) return "skipped";

    // Every id a booking for this fee could have been saved under.
    const ids = [...new Set([record?.bookingId, hold.bookingId].filter(Boolean).map(String))];
    if (await this.bookingExists(userId, hold.key, ids)) return await this.settle(userId, hold, record?.gen);

    // Take the request over, so no retry and no other reconciler acts on it while this one does.
    const gen = Math.max(record?.gen ?? 0, hold.gen) + 1;
    if (record && record.state !== "closed") {
      if (!(await this.bookingRequestRepository.takeOver(record._id as ObjectId, record.gen, gen, now, CLAIM_LEASE_MS))) return "skipped";
    } else if (!record) {
      const bookingId = hold.bookingId ?? new ObjectId();
      if (!(await this.bookingRequestRepository.claimExpired(userId, hold.key, bookingId, gen, now, CLAIM_LEASE_MS))) return "skipped";
    }
    // From here the old worker can neither settle the fee nor give it back.
    if (!(await this.walletClient.adoptHold(userId, hold.key, gen))) return "skipped";

    // Fence, then look once more: after this no booking can appear under any of these ids.
    for (const id of ids) {
      if ((await this.bookingRepository.fenceId(id, now)) === "booking") return await this.settle(userId, hold, gen);
    }
    if (await this.bookingExists(userId, hold.key, ids)) return await this.settle(userId, hold, gen);

    // Closed before the money moves. A record already closed means an earlier pass got this far and stopped.
    if (record?.state !== "closed" && !(await this.bookingRequestRepository.seal(userId, hold.key, gen, now))) return "skipped";
    if (!(await this.walletClient.releaseAbandonedHold(userId, BOOKING_FEE_PAISE, hold.key, gen))) return "skipped";
    await this.walletClient.writeAbandonedLines(userId, BOOKING_FEE_PAISE, hold.key, hold.cycle ?? 0, hold.bookingId);
    return "released";
  }

  private async bookingExists(userId: string, key: string, ids: string[]): Promise<boolean> {
    for (const id of ids) {
      if ((await this.bookingRepository.stateOfId(id)) === "booking") return true;
    }
    return !!(await this.bookingRepository.findByClientRequestId(userId, key));
  }

  /** The booking exists, so the fee stays with it: whatever its state, its own closure rules decide any refund. */
  private async settle(userId: string, hold: IRequestHold, recordGen = 0): Promise<HoldOutcome> {
    const gen = Math.max(recordGen, hold.gen);
    await this.walletClient.recordFeeTaken(userId, BOOKING_FEE_PAISE, hold.key, hold.cycle ?? 0, hold.bookingId);
    const settled = await this.walletClient.settleRequest(userId, hold.key, gen);
    await this.bookingRequestRepository.complete(userId, hold.key, gen);
    return settled ? "settled" : "skipped";
  }
}
