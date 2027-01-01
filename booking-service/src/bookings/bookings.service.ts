import { HttpStatus, Injectable, Logger } from "@nestjs/common";
import { ObjectId } from "bson";
import { createHash, randomUUID } from "node:crypto";
import type { ICar } from "../clients/car/car";
import { CarClient } from "../clients/car/car.client";
import { CommissionClient } from "../clients/commission/commission.client";
import { DEFAULT_TARIFF_PAISE_PER_KWH, type IStation, type IStationConnector } from "../clients/station/station";
import { StationClient } from "../clients/station/station.client";
import { WalletClient } from "../clients/wallet/wallet.client";
import { ERROR_CODES } from "../constants/error-codes";
import { BOOKING_MESSAGES, CAR_MESSAGES, STUCK_PAYMENT_MESSAGES, WALLET_MESSAGES } from "../constants/messages";
import { closureRefundKey, PAYOUT_RETRY_BASE_MS, retryDelay } from "../energy-payments/energy-payment.constants";
import { EnergyPaymentService } from "../energy-payments/energy-payment.service";
import { NotificationsService } from "../notifications/notifications.service";
import { logSweepFailure, type OnSweepFailure } from "../sweeps/sweep-failure";
import { AppError } from "../utils/app-error";
import { failureReason } from "../utils/failure-reason";
import { isId } from "../utils/object-id";
import { DAY_MS, HOUR_MS, istDateStart, istMidnight, istText, istYmd, slotStartProblem } from "./booking-slots";
import { WalkInRepository } from "../walk-ins/infrastructure/persistence/walk-in.repository";
import {
  SLOT_UTC_OFFSET_MINUTES,
  BOOKING_FEE_PAISE,
  BOOKING_WINDOW_DAYS,
  chargerCurrent,
  DRIVER_CANCEL_NOTE,
  EXPIRED_NOTE,
  FIRST_SLOT_HOUR,
  FREE_CANCEL_HOURS,
  LATE_CANCEL_NOTE,
  LAST_SLOT_HOUR,
  PAYMENT_METHOD,
  RESCHEDULE_HOURS,
  SLOT_MINUTES,
  STATION_OFFLINE_NOTE,
} from "./booking.constants";
import { answerDeadline, customerIdOf, paidParts, paymentStatusFor } from "./booking.rules";
import { chargeMinutes, chargerIdFor, energyFromSoc, tariffOf } from "./charging-estimate";
import type { BookingStatus, IBooking } from "./domain/booking";
import { BookingRequestRepository } from "./infrastructure/persistence/booking-request.repository";
import { BookingRepository } from "./infrastructure/persistence/booking.repository";

/** The battery levels a driver gives: where the battery is now, and where they want it, in percent. */
export interface SocRange {
  current: number;
  target: number;
}

export interface IQuote {
  batteryKwh: number;
  socCurrent: number;
  socTarget: number;
  /** The estimated energy needed: battery × (target − current) ÷ 100. An estimate, before charging losses. */
  energyKwh: number;
  /** The station's price per kWh, in paise. */
  tariffPaisePerKwh: number;
  /** Estimated energy × tariff. The final cost is on the energy actually delivered. */
  estimatedCostPaise: number;
  /** About how long that takes at this charger. Absent when the charger's power is not stated. */
  estimatedMinutes?: number;
  /** The fixed booking fee. */
  bookingFeePaise: number;
  /** Paid when booking: only the booking fee. */
  amountPaise: number;
  chargerIndex: number;
  chargerId: string;
}

/** Free slots on one day, per compatible charger. */
export interface ISlotList {
  stationId: string;
  /** The IST date the slots are for, YYYY-MM-DD. */
  date: string;
  chargers: {
    chargerIndex: number;
    chargerId: string;
    connectorType: IStationConnector["type"];
    powerKw?: number;
    current: "AC" | "DC";
    /** Bookable one-hour slots, in order. */
    slots: { startsAt: string; endsAt: string }[];
    /** Slots another driver has, or is using now: shown as taken, not offered. */
    bookedSlots: { startsAt: string; endsAt: string }[];
    /** How many of the day's slots were left out, and why. */
    excluded: { past: number; beyondWindow: number; booked: number; driverBusy: number };
  }[];
}

/** What happens to the money when a booking is closed. */
export interface CloseOptions {
  status: "cancelled" | "rejected";
  note: string;
  from: BookingStatus[];
  /** Goes back to the driver. */
  refundPaise: number;
  /** Stays with the station: the booking fee when a late cancellation is not approved. */
  keepPaise?: number;
  /** The wallet line the driver sees for the refund. */
  refundNote: string;
  /** More fields to set on the booking at the same moment, e.g. the cancellation decision. */
  extra?: Record<string, unknown>;
}

/** The levels must be 0–100 with the target above the current one. */
const assertSoc = (soc: SocRange): void => {
  const ok = Number.isFinite(soc.current) && Number.isFinite(soc.target) && soc.current >= 0 && soc.target <= 100 && soc.target > soc.current;
  if (!ok) throw new AppError(BOOKING_MESSAGES.SOC_INVALID, HttpStatus.BAD_REQUEST, ERROR_CODES.VALIDATION);
};

/** True when the database refused a write because a unique index was hit. `field` narrows it to one index. */
const isDuplicateKey = (e: unknown, field?: string): boolean => {
  const err = e as { code?: number; keyPattern?: Record<string, unknown> };
  return err.code === 11000 && (field === undefined || err.keyPattern?.[field] !== undefined);
};

/** What makes two booking requests "the same request" for idempotency: every input that decides the booking. */
const requestHashOf = (stationId: string, carId: string, startsAt: Date, soc?: SocRange, chargerIndex?: number): string =>
  createHash("sha256")
    .update(JSON.stringify([stationId, carId, startsAt.getTime(), soc?.current ?? null, soc?.target ?? null, chargerIndex ?? null]))
    .digest("hex");

/** How a refund that failed is retried: the delay doubles from `baseMs` up to `maxMs`, and a claim holds a refund for `leaseMs`. */
export interface RefundRetry {
  baseMs: number;
  maxMs: number;
  leaseMs: number;
}
export const REFUND_RETRY: RefundRetry = { baseMs: 30_000, maxMs: 3_600_000, leaseMs: 60_000 };
/** Live keyed bookings looked at per sweep pass. */
export const ORPHAN_SWEEP_BATCH = 100;
/** How long a request owns its idempotency key before a retry may take over. Far longer than booking takes. */
const REQUEST_LEASE_MS = 60_000;
/** A request that finds its key in use waits up to this long (polls x interval) for the owner, then answers REQUEST_IN_PROGRESS. */
const IN_PROGRESS_POLLS = 10;
const IN_PROGRESS_POLL_MS = 150;

/**
 * This worker no longer owns the request: a newer one took it over. It must change nothing and report nothing final; the
 * caller repeats the same request and gets whatever the newer worker decided.
 */
class StaleRequestError extends AppError {
  constructor() {
    super(BOOKING_MESSAGES.REQUEST_IN_PROGRESS, HttpStatus.CONFLICT, ERROR_CODES.REQUEST_IN_PROGRESS);
  }
}

/** The result of placing a booking. `replayed` is true when the idempotency key had already made this booking. */
export interface PlacedBooking {
  booking: IBooking;
  replayed: boolean;
}

/** What a driver does with bookings, and what happens to the money when one is closed or its charging ends. */
@Injectable()
export class BookingsService {
  private readonly logger = new Logger(BookingsService.name);

  constructor(
    private readonly bookingRepository: BookingRepository,
    private readonly walletClient: WalletClient,
    private readonly carClient: CarClient,
    private readonly stationClient: StationClient,
    private readonly notificationsService: NotificationsService,
    /** Takes the platform's commission from a paid charging transaction when the owner is on the commission plan. */
    private readonly commissionClient?: CommissionClient,
    /** Needed only for requests with a clientRequestId. */
    private readonly bookingRequestRepository?: BookingRequestRepository,
    /**
     * Takes the driver's payment for the energy and pays the owner, durably and idempotently (Phase 7a). The running service
     * always has one: Nest does not start without it. Without it, payForEnergy, completion and cancellation move money with
     * the older inline code below, which is not crash-safe: it is kept only so the unit tests written against it still run
     * unchanged, and is to be removed with them.
     */
    private readonly energyPaymentService?: EnergyPaymentService,
    /** Tells whether a walk-in is on a charger, before a slot already running is given out. */
    private readonly walkInRepository?: WalkInRepository,
  ) {}

  /**
   * What a booking would cost: the energy the car needs to go from the current to the wanted battery level, priced at
   * the station's tariff, plus the fixed booking fee paid now. Without a charger, the fastest one that fits the car.
   */
  async quote(userId: string, stationId: string, carId: string, soc: SocRange, chargerIndex?: number): Promise<IQuote> {
    assertSoc(soc);
    const { station, car } = await this.loadPair(userId, stationId, carId);
    const { index, connector } = this.pickCharger(station, car, chargerIndex);
    const energyKwh = energyFromSoc(car.batteryKwh!, soc.current, soc.target);
    const tariff = tariffOf(station);
    const estimatedMinutes = chargeMinutes(energyKwh, connector.powerKw);
    return {
      batteryKwh: car.batteryKwh!,
      socCurrent: soc.current,
      socTarget: soc.target,
      energyKwh,
      tariffPaisePerKwh: tariff,
      estimatedCostPaise: Math.round(energyKwh * tariff),
      ...(estimatedMinutes !== undefined ? { estimatedMinutes } : {}),
      bookingFeePaise: BOOKING_FEE_PAISE,
      amountPaise: BOOKING_FEE_PAISE,
      chargerIndex: index,
      chargerId: chargerIdFor(station, index),
    };
  }

  async book(userId: string, stationId: string, carId: string, startsAtIso: string, soc?: SocRange, chargerIndex?: number): Promise<IBooking> {
    return (await this.place(userId, stationId, carId, startsAtIso, soc, chargerIndex)).booking;
  }

  /**
   * The booking made earlier with this idempotency key, when there is one. The same key must mean the same request: with
   * different details it is refused. Looked up by driver, so one driver's key can never reach another driver's booking.
   */
  private async earlierBooking(userId: string, clientRequestId: string, requestHash: string): Promise<IBooking | null> {
    const earlier = await this.findFundedBooking(userId, clientRequestId);
    if (!earlier) return null;
    if (earlier.requestHash !== requestHash) throw new AppError(BOOKING_MESSAGES.IDEMPOTENCY_KEY_REUSED, HttpStatus.CONFLICT, ERROR_CODES.IDEMPOTENCY_KEY_REUSED);
    return earlier;
  }

  /**
   * The booking saved under a key, unless it is an orphan: a stale worker saved it after the fee had been given back and its
   * own clean-up failed. An orphan is voided here (refunded, slot freed, key released) and reported as not found, so it is
   * never replayed or left to be refunded a second time by a reject or an expiry. Bookings with no wallet entry predate
   * keyed fees and are left alone.
   */
  private async findFundedBooking(userId: string, key: string): Promise<IBooking | null> {
    const found = await this.bookingRepository.findByClientRequestId(userId, key);
    if (!found) return null;
    return (await this.voidIfUnfunded(found)) ? null : found;
  }

  /**
   * True when the booking is live but the wallet says its fee was given back (an orphan), after voiding it. The wallet entry
   * for the key is the authority, never the booking's own payment fields. Every path that is about to refund, expire, reject
   * or confirm a booking asks this first. Voiding is one conditional update, so concurrent callers cannot both do it.
   */
  async voidIfUnfunded(booking: IBooking): Promise<boolean> {
    if (!booking.clientRequestId || !booking.holdsSlot) return false;
    if (!(await this.walletClient.isFeeReleased(customerIdOf(booking), booking.clientRequestId, booking.holdCycle ?? 0))) return false;
    await this.voidUnfundedBooking(booking._id);
    return true;
  }

  /**
   * For a client that lost the answer to a keyed request: settles the key for good if that is provably safe (see
   * BookingRequestRepository.close). `closed` means no booking exists under the key and none can ever be made; `created`
   * comes with the booking; `in_progress` and `unprovable` change nothing and mean "not known yet". Only the driver's own key.
   */
  async closeRequest(userId: string, clientRequestId: string): Promise<{ outcome: "closed" | "created" | "in_progress" | "unprovable"; booking?: IBooking }> {
    const requests = this.bookingRequestRepository;
    if (!requests) throw new Error("Closing a booking request needs the booking request repository.");
    const r = await requests.close(userId, clientRequestId, new Date());
    if (r.kind !== "created") return { outcome: r.kind };
    const booking = await this.bookingRepository.findByClientRequestId(userId, clientRequestId);
    return booking ? { outcome: "created", booking } : { outcome: "created" };
  }

  /** Where the next sweep batch starts. Lost on restart, which only means the sweep starts from the beginning again. */
  private sweepAfter: ObjectId | null = null;

  /**
   * The durable cleanup of orphans: live keyed bookings whose wallet entry says the fee was given back. Takes one bounded
   * batch per call and carries on from where the last call stopped, wrapping at the end, so every live booking is looked at
   * over time. Each one is judged by the wallet entry alone and voided by the same single conditional update the request,
   * reject and expiry paths use, so concurrent workers cannot both void it. No money moves (the fee already went back), no
   * notification is sent, and a failure on one booking does not stop the batch: the next pass looks again.
   */
  async reconcileOrphans(
    batchSize = ORPHAN_SWEEP_BATCH,
    retry: RefundRetry = REFUND_RETRY,
    onFailure?: OnSweepFailure,
  ): Promise<{ scanned: number; voided: number; failed: number; refunded?: number }> {
    // Refunds owed by closed bookings first (a crash between a closure and its credit leaves one pending).
    let refunded = 0;
    let refundFailed = 0;
    // Each is claimed (its retry time pushed out by the lease) before it is tried, so workers never share one, and a failure
    // defers only that refund with a growing delay: the sweep always moves on to the next one that is due.
    const tried: ObjectId[] = [];
    for (let n = 0; n < batchSize; n++) {
      const now = new Date();
      const owed = await this.bookingRepository.claimPendingRefund(now, retry.leaseMs, tried);
      if (!owed) break;
      tried.push(owed._id);
      try {
        if (await this.settleRefund(owed)) refunded++;
      } catch (e) {
        refundFailed++;
        const attempts = owed.refundObligation?.attempts ?? 0;
        const reason = failureReason(e);
        await this.bookingRepository.deferRefund(owed._id, owed.refundObligation?.claimToken, now, Math.min(retry.baseMs * 2 ** attempts, retry.maxMs), reason).catch(() => undefined);
        onFailure?.({ entity: "booking", id: owed._id.toString(), obligation: "booking_fee_refund", attempts: attempts + 1, reason });
      }
    }
    // Then the refunds no wallet entry tracks (see IBooking.closureRefund), the same way.
    const tried2: ObjectId[] = [];
    for (let n = 0; this.energyPaymentService && n < batchSize; n++) {
      const now = new Date();
      const owed = await this.bookingRepository.claimClosureRefund(now, retry.leaseMs, tried2);
      if (!owed) break;
      tried2.push(owed._id);
      try {
        if (await this.settleClosureRefund(owed)) refunded++;
      } catch (e) {
        refundFailed++;
        const attempts = owed.closureRefund?.attempts ?? 0;
        const reason = failureReason(e);
        await this.bookingRepository.deferClosureRefund(owed._id, now, Math.min(retry.baseMs * 2 ** attempts, retry.maxMs), reason).catch(() => undefined);
        onFailure?.({ entity: "booking", id: owed._id.toString(), obligation: "driver_refund", attempts: attempts + 1, reason });
      }
    }
    const batch = await this.bookingRepository.findLiveKeyed(this.sweepAfter, batchSize);
    this.sweepAfter = batch.length < batchSize ? null : batch[batch.length - 1]!._id;
    let voided = 0;
    let failed = 0;
    for (const booking of batch) {
      try {
        if (!(await this.walletClient.isFeeReleased(customerIdOf(booking), booking.clientRequestId!, booking.holdCycle ?? 0))) continue;
        if (await this.bookingRepository.voidUnfunded(booking._id, new Date())) voided++;
      } catch (e) {
        failed++;
        onFailure?.({ entity: "booking", id: booking._id.toString(), obligation: "orphan_booking", attempts: 0, reason: failureReason(e) });
      }
    }
    return { scanned: batch.length, voided, failed: failed + refundFailed, refunded };
  }

  /** Cancels a booking that has no fee behind it. Retried, because leaving it live is the one outcome that costs money. */
  private async voidUnfundedBooking(bookingId: ObjectId | string): Promise<void> {
    let lastError: unknown;
    for (let attempt = 0; attempt < 3; attempt++) {
      try {
        await this.bookingRepository.voidUnfunded(bookingId, new Date());
        return;
      } catch (e) {
        lastError = e;
      }
    }
    throw lastError;
  }

  /**
   * Books a slot. Without a `clientRequestId` the fee is taken, the booking saved and the fee given back if it cannot be
   * saved. With one the call is idempotent and crash-safe (see placeKeyed): repeating it, even after a failure part-way,
   * never takes the fee twice and never leaves it taken without a booking.
   */
  async place(userId: string, stationId: string, carId: string, startsAtIso: string, soc?: SocRange, chargerIndex?: number, clientRequestId?: string): Promise<PlacedBooking> {
    if (soc) assertSoc(soc);
    const startsAt = new Date(startsAtIso);
    if (clientRequestId) return await this.placeKeyed(userId, stationId, carId, startsAt, soc, chargerIndex, clientRequestId, true);
    // A request without a key gets one of the server's own, so its fee can be recovered after a crash like any other. It is
    // not stored on the booking: what such a booking looks like, and how it is closed, do not change.
    if (this.bookingRequestRepository) return await this.placeKeyed(userId, stationId, carId, startsAt, soc, chargerIndex, randomUUID(), false);

    // Without the request repository (unit tests only; the app always has one) the older, not crash-safe, steps run.
    const p = await this.prepare(userId, stationId, carId, startsAt, soc, chargerIndex);
    const bookingId = new ObjectId();
    // Money first, so the wallet can never go negative. If the booking cannot be saved, the money goes back.
    const paymentTransactionId = await this.walletClient.pay(userId, BOOKING_FEE_PAISE, bookingId);
    let booking: IBooking;
    try {
      booking = await this.bookingRepository.create(this.bookingRow(userId, bookingId, p, startsAt, soc, paymentTransactionId));
    } catch (e) {
      await this.walletClient.refund(userId, BOOKING_FEE_PAISE, bookingId);
      throw this.refusalFor(e);
    }
    await this.notifyNewBooking(p, startsAt);
    return { booking, replayed: false };
  }

  /**
   * The idempotent booking. The steps, and what a crash after each leaves, so a retry with the same key always converges:
   *  1. A booking already saved under the key is returned (a replay). Nothing else happens.
   *  2. The key is claimed (booking_requests): one request at a time owns it, and the claim fixes the booking's id.
   *  3. The fee is taken and the key noted on the wallet in one atomic update (payForRequest). A retry finds the key noted
   *     and does not take it again. A crash here leaves the fee held, the claim open, and no booking.
   *  4. The booking is saved under the claimed id. A retry that finds it already saved returns it.
   *  5. If it cannot be saved the fee is given back, once (refundForRequest is a no-op when nothing is held).
   *  6. The key is cleared from the wallet, the claim is marked done, and the owner is told (a failure there changes nothing).
   * A request refused for good (slot taken, no balance, bad input) gives back anything it held and frees the key. An
   * unexpected failure keeps what is held, ends the lease, and the next retry carries on from where this one stopped.
   */
  private async placeKeyed(
    userId: string,
    stationId: string,
    carId: string,
    startsAt: Date,
    soc: SocRange | undefined,
    chargerIndex: number | undefined,
    key: string,
    /** True when the key is the caller's: it is then stored on the booking. */
    stamp: boolean,
  ): Promise<PlacedBooking> {
    const requests = this.bookingRequestRepository;
    if (!requests) throw new Error("Idempotent booking needs the booking request repository.");
    const requestHash = requestHashOf(stationId, carId, startsAt, soc, chargerIndex);

    // Before any rule that depends on the clock or the wallet: a replay must still answer after the slot has begun.
    const saved = await this.earlierBooking(userId, key, requestHash);
    if (saved) return { booking: saved, replayed: true };

    const claim = await requests.claim(userId, key, requestHash, new ObjectId(), new Date(), REQUEST_LEASE_MS);
    if (claim.kind === "closed") throw new AppError(BOOKING_MESSAGES.REQUEST_CLOSED, HttpStatus.CONFLICT, ERROR_CODES.REQUEST_CLOSED);
    if (claim.kind === "mismatch") throw new AppError(BOOKING_MESSAGES.IDEMPOTENCY_KEY_REUSED, HttpStatus.CONFLICT, ERROR_CODES.IDEMPOTENCY_KEY_REUSED);
    if (claim.kind === "in_progress") {
      // The same request is being carried out right now. Give it a moment to finish, then answer with its booking.
      for (let wait = 0; wait < IN_PROGRESS_POLLS; wait++) {
        await new Promise((resolve) => setTimeout(resolve, IN_PROGRESS_POLL_MS));
        const finished = await this.earlierBooking(userId, key, requestHash);
        if (finished) return { booking: finished, replayed: true };
      }
      throw new AppError(BOOKING_MESSAGES.REQUEST_IN_PROGRESS, HttpStatus.CONFLICT, ERROR_CODES.REQUEST_IN_PROGRESS);
    }
    if (claim.kind === "done") {
      const done = await this.earlierBooking(userId, key, requestHash);
      if (done) return { booking: done, replayed: true };
      throw new AppError(BOOKING_MESSAGES.REQUEST_IN_PROGRESS, HttpStatus.CONFLICT, ERROR_CODES.REQUEST_IN_PROGRESS);
    }

    const { gen } = claim;
    // The id this claim saves its booking under. carryOut moves it on when an earlier one has been fenced.
    const claimed = { id: claim.bookingId };
    try {
      const placed = await this.carryOut(userId, key, stamp, requestHash, claimed, gen, stationId, carId, startsAt, soc, chargerIndex);
      await requests.complete(userId, key, gen).catch(() => false);
      return placed;
    } catch (e) {
      // A newer worker owns the request. Every write this worker could still make is conditional on its generation, so
      // there is nothing left to undo or finish: it only reports that the request is being handled elsewhere.
      if (e instanceof StaleRequestError) throw e;
      if (e instanceof AppError) {
        // A booking already saved under this key (by an older worker, still running or dead) holds the fee: this refusal
        // may be about that very booking. Give nothing back; the retry replays it.
        const present = await this.findFundedBooking(userId, key).catch(() => null);
        if (present && present.requestHash === requestHash) throw new StaleRequestError();
        // Refused for good. No worker of this claim or an older one may save it from now on, and whatever was taken for it
        // is given back (a no-op when nothing is held). This is done even when nothing is held: a stalled worker may yet take it.
        try {
          if ((await this.giveBackFee(userId, claimed.id, key, gen)) === "booked") throw new StaleRequestError();
        } catch (refundError) {
          if (refundError instanceof StaleRequestError) throw refundError;
          await requests.abandon(userId, key, gen, new Date()).catch(() => false);
          throw refundError;
        }
        // If a newer worker took over meanwhile, its outcome is the outcome: this refusal may not be reported as final.
        if (!(await requests.fail(userId, key, gen).catch(() => false))) throw new StaleRequestError();
      } else {
        // Unexpected: keep the claim and anything held. A retry resumes (and refunds, if the booking still cannot be saved).
        await requests.abandon(userId, key, gen, new Date()).catch(() => false);
      }
      throw e;
    }
  }

  /**
   * The only way the fee of a booking that was not made is given back by a request. The booking id is fenced first, so that
   * after the credit no worker, however stalled, can save the booking it paid for: `_id` is unique, and only one of the two
   * can be stored there. "booked": a booking got there first, so the fee is its, and stays. "refunded": this call returned
   * it. "nothing": nothing was held by this generation or an older one.
   */
  private async giveBackFee(userId: string, bookingId: ObjectId, key: string, gen: number): Promise<"booked" | "refunded" | "nothing"> {
    if ((await this.bookingRepository.fenceId(bookingId, new Date())) === "booking") return "booked";
    return (await this.walletClient.refundForRequest(userId, BOOKING_FEE_PAISE, bookingId, key, gen)) ? "refunded" : "nothing";
  }

  /**
   * Steps 3 to 6 of placeKeyed, run by the worker that owns generation `gen`. Every money step and every request-state step
   * is conditional on that generation, and a worker that finds it is no longer current throws StaleRequestError.
   */
  private async carryOut(
    userId: string,
    key: string,
    stamp: boolean,
    requestHash: string,
    claimed: { id: ObjectId },
    gen: number,
    stationId: string,
    carId: string,
    startsAt: Date,
    soc: SocRange | undefined,
    chargerIndex?: number,
  ): Promise<PlacedBooking> {
    const p = await this.prepare(userId, stationId, carId, startsAt, soc, chargerIndex);
    const paid = await this.walletClient.payForRequest(userId, BOOKING_FEE_PAISE, claimed.id, key, gen);
    if (paid.status !== "paid") {
      if (paid.status === "fenced") throw new StaleRequestError();
      // A newer worker already saved the booking and settled the fee: this one has nothing to do but report it.
      const saved = await this.bookingRepository.findByClientRequestId(userId, key);
      if (saved && saved.requestHash === requestHash) return { booking: saved, replayed: true };
      throw new StaleRequestError();
    }

    // Last look before the insert: a worker that was replaced (the fee given back or owned by a newer worker) must not save anything.
    const hold = await this.walletClient.requestHoldState(userId, key);
    if (!hold || hold.gen > gen || hold.state === "released") throw new StaleRequestError();

    let booking: IBooking;
    for (let renewed = false; ;) {
      try {
        booking = await this.bookingRepository.create(this.bookingRow(userId, claimed.id, p, startsAt, soc, paid.transactionId, stamp ? { key, requestHash, holdCycle: paid.cycle } : undefined));
        break;
      } catch (e) {
        if (isDuplicateKey(e)) {
          // Another worker (or an earlier attempt) of this same request already saved it, under the same id: that booking holds
          // the fee. Whoever settles the fee first tells the owner, so exactly one worker does.
          const earlier = await this.bookingRepository.findByClientRequestId(userId, key);
          if (earlier && earlier.requestHash === requestHash) {
            if (await this.walletClient.settleRequest(userId, key, gen)) await this.notifyNewBooking(p, startsAt);
            return { booking: earlier, replayed: true };
          }
        }
        // An error is not proof that nothing was saved: ask before giving any money back. If this fails too, the fee stays held.
        let state = await this.bookingRepository.stateOfId(claimed.id);
        if (state === "fenced" && isDuplicateKey(e, "_id")) {
          // The id was fenced: a save failed, or the request was refused. Only the current owner may carry on, under a new one.
          const next = new ObjectId();
          if (!renewed && (await this.bookingRequestRepository!.renewBookingId(userId, key, gen, next))) {
            claimed.id = next;
            renewed = true;
            continue;
          }
          // Not the owner any more. It may have taken the fee after the refusal: nothing can be booked with it, so it goes back.
          await this.giveBackFee(userId, claimed.id, key, gen);
          throw new StaleRequestError();
        }
        // Unless the database definitely refused it (a taken slot), the write may still be on its way: stop it first.
        if (state === "none" && !isDuplicateKey(e)) state = await this.bookingRepository.fenceId(claimed.id, new Date());
        // Not saved: give the fee back, once, if this worker still holds it. If it does not, it is stale and says nothing final.
        const given = state === "booking" ? "booked" : await this.giveBackFee(userId, claimed.id, key, gen);
        if (given === "booked") {
          booking = (await this.bookingRepository.findById(claimed.id))!;
          break;
        }
        if (given === "nothing") throw new StaleRequestError();
        throw this.refusalFor(e);
      }
    }

    // Saved. Without a caller's key nobody will retry, so a failure to settle must not turn success into an error: the
    // reconciler settles it.
    const settled = await this.walletClient.settleRequest(userId, key, gen).catch((e: unknown) => {
      if (stamp) throw e;
      return true;
    });
    if (!settled) {
      // This worker was replaced while it was saving. If the newer worker holds the fee for this booking, the booking is right
      // and that worker finishes it. If it gave the fee back (it refused the request), this booking must not stay.
      const gone = await this.walletClient.isFeeReleased(userId, key, paid.cycle).catch(() => false);
      if (gone) {
        await this.voidUnfundedBooking(claimed.id);
        throw new StaleRequestError();
      }
      return { booking, replayed: true };
    }
    await this.notifyNewBooking(p, startsAt);
    return { booking, replayed: false };
  }

  /** Everything booking needs that does not touch money, checked in the order booking has always checked it. */
  private async prepare(userId: string, stationId: string, carId: string, startsAt: Date, soc: SocRange | undefined, chargerIndex?: number) {
    const problem = slotStartProblem(startsAt, Date.now());
    if (problem) throw new AppError(problem, HttpStatus.BAD_REQUEST, ERROR_CODES.VALIDATION);
    const { station, car } = await this.loadPair(userId, stationId, carId);
    const { index, connector } = this.pickCharger(station, car, chargerIndex);
    // A slot already running is free only while nobody is on the charger.
    if (startsAt.getTime() <= Date.now() && (await this.chargerInUse(station._id, index))) {
      throw new AppError(BOOKING_MESSAGES.SLOT_TAKEN, HttpStatus.CONFLICT, ERROR_CODES.SLOT_TAKEN);
    }
    return {
      station,
      car,
      index,
      connector,
      // The energy is an estimate from the battery levels. The booking is priced at the station's tariff as it is now.
      // Without the levels it is not known yet: the station enters them when charging starts.
      energyKwh: soc ? energyFromSoc(car.batteryKwh!, soc.current, soc.target) : 0,
      endsAt: new Date(startsAt.getTime() + SLOT_MINUTES * 60_000),
      chargerId: chargerIdFor(station, index),
    };
  }

  private bookingRow(
    userId: string,
    bookingId: ObjectId,
    p: Awaited<ReturnType<BookingsService["prepare"]>>,
    startsAt: Date,
    soc: SocRange | undefined,
    paymentTransactionId: string,
    idempotency?: { key: string; requestHash: string; holdCycle: number },
  ): Partial<IBooking> {
    const { station, car, index, connector } = p;
    return {
      _id: bookingId,
      userId: new ObjectId(userId),
      stationId: station._id,
      ownerId: station.ownerId,
      carId: car._id,
      stationName: station.name,
      ...(station.code ? { stationCode: station.code } : {}),
      carLabel: car.registrationNumber ? `${car.nickname} · ${car.registrationNumber}` : car.nickname,
      car: {
        nickname: car.nickname,
        ...(car.registrationNumber ? { registrationNumber: car.registrationNumber } : {}),
        ...(car.batteryKwh !== undefined ? { batteryKwh: car.batteryKwh } : {}),
        connectorType: car.connectorType,
      },
      chargerIndex: index,
      chargerId: p.chargerId,
      chargerType: chargerCurrent(connector.type, connector.powerKw),
      chargerConnector: connector.type,
      ...(connector.powerKw !== undefined ? { chargerPowerKw: connector.powerKw } : {}),
      startsAt,
      endsAt: p.endsAt,
      ...(startsAt.getTime() <= Date.now() ? { bookedLate: true } : {}),
      ...(soc ? { socCurrent: soc.current, socTarget: soc.target } : {}),
      energyKwh: p.energyKwh,
      tariffPaisePerKwh: tariffOf(station),
      bookingFeePaise: BOOKING_FEE_PAISE,
      // Nothing is paid for energy up front. It is charged after charging, on what is used.
      energyPaise: 0,
      amountPaise: BOOKING_FEE_PAISE,
      paymentStatus: "paid",
      paymentMethod: PAYMENT_METHOD,
      paymentTransactionId,
      // The owner confirms or rejects. Until then the slot is held and the money is paid.
      status: "pending",
      holdsSlot: true,
      ...(idempotency ? { clientRequestId: idempotency.key, requestHash: idempotency.requestHash, holdCycle: idempotency.holdCycle } : {}),
      issues: [],
    };
  }

  /** Why a booking could not be saved, as the error the driver sees. Anything else is passed on as it is. */
  private refusalFor(e: unknown): unknown {
    // The driver's own index (userId + hour) refused: they already hold this hour somewhere.
    if (isDuplicateKey(e, "userId")) return new AppError(BOOKING_MESSAGES.DRIVER_ALREADY_BOOKED, HttpStatus.CONFLICT, ERROR_CODES.DRIVER_ALREADY_BOOKED);
    if (isDuplicateKey(e)) return new AppError(BOOKING_MESSAGES.SLOT_TAKEN, HttpStatus.CONFLICT, ERROR_CODES.SLOT_TAKEN);
    return e;
  }

  /** Tells the owner. The booking is already saved, so a failure here must not undo it or its fee. */
  private async notifyNewBooking(p: Awaited<ReturnType<BookingsService["prepare"]>>, startsAt: Date): Promise<void> {
    await this.warnWalkIn(p.station._id, p.index, startsAt);
    try {
      await this.notificationsService.notify(
        p.station.ownerId.toString(),
        BOOKING_MESSAGES.NOTIFY_NEW_TITLE,
        `${p.car.nickname} wants ${p.chargerId} at ${p.station.name} on ${istText(startsAt)}. Confirm or reject it in Bookings.`,
      );
    } catch {
      // The owner still sees the booking in their list.
    }
  }

  async list(userId: string): Promise<IBooking[]> {
    await this.expireStale();
    return await this.bookingRepository.listByUser(userId);
  }

  /**
   * The driver moves a booking to another free slot on the same charger, once, more than RESCHEDULE_HOURS before it. It
   * needs no approval: the fee, price and status stay, and the station is told.
   */
  async reschedule(userId: string, bookingId: string, startsAtIso: string): Promise<IBooking> {
    const refuse = (message: string) => new AppError(message, HttpStatus.CONFLICT, ERROR_CODES.VALIDATION);
    const booking = await this.bookingRepository.findOwned(userId, bookingId);
    if (!booking) throw new AppError(BOOKING_MESSAGES.NOT_FOUND, HttpStatus.NOT_FOUND, ERROR_CODES.NOT_FOUND);
    if ((booking.status !== "pending" && booking.status !== "confirmed") || booking.chargerIndex === undefined) throw refuse(BOOKING_MESSAGES.CANNOT_RESCHEDULE);
    if (booking.rescheduledAt) throw refuse(BOOKING_MESSAGES.ALREADY_RESCHEDULED);
    if (booking.cancellationRequest?.requestedAt) throw refuse(BOOKING_MESSAGES.CANCEL_ALREADY_REQUESTED);
    if (booking.startsAt.getTime() - Date.now() < RESCHEDULE_HOURS * HOUR_MS) throw refuse(BOOKING_MESSAGES.RESCHEDULE_TOO_LATE);

    const startsAt = new Date(startsAtIso);
    if (startsAt.getTime() === booking.startsAt.getTime()) throw refuse(BOOKING_MESSAGES.RESCHEDULE_SAME_SLOT);
    const problem = slotStartProblem(startsAt, Date.now());
    if (problem) throw new AppError(problem, HttpStatus.BAD_REQUEST, ERROR_CODES.VALIDATION);
    const station = await this.stationClient.findApprovedById(booking.stationId.toString());
    if (!station) throw new AppError(BOOKING_MESSAGES.STATION_NOT_FOUND, HttpStatus.NOT_FOUND, ERROR_CODES.NOT_FOUND);
    if (station.status === "offline") throw new AppError(BOOKING_MESSAGES.STATION_OFFLINE, HttpStatus.CONFLICT, ERROR_CODES.STATION_OFFLINE);
    if (await this.voidIfUnfunded(booking)) throw refuse(BOOKING_MESSAGES.CANNOT_RESCHEDULE);
    const running = startsAt.getTime() <= Date.now();
    if (running && (await this.chargerInUse(booking.stationId, booking.chargerIndex))) throw new AppError(BOOKING_MESSAGES.SLOT_TAKEN, HttpStatus.CONFLICT, ERROR_CODES.SLOT_TAKEN);

    let moved: IBooking | null;
    try {
      moved = await this.bookingRepository.reschedule(booking._id, booking.startsAt, {
        startsAt,
        endsAt: new Date(startsAt.getTime() + SLOT_MINUTES * 60_000),
        rescheduledAt: new Date(),
        rescheduledFrom: booking.startsAt,
        ...(running ? { bookedLate: true } : {}),
      });
    } catch (e) {
      throw this.refusalFor(e);
    }
    if (!moved) throw refuse(BOOKING_MESSAGES.CANNOT_RESCHEDULE);
    if (moved.ownerId) {
      await this.notificationsService.notify(
        moved.ownerId.toString(),
        BOOKING_MESSAGES.NOTIFY_RESCHEDULED_TITLE,
        `${moved.carLabel} moved ${moved.chargerId ?? "the slot"} at ${moved.stationName} from ${istText(booking.startsAt)} to ${istText(moved.startsAt)}.`,
      );
    }
    await this.warnWalkIn(moved.stationId, moved.chargerIndex!, moved.startsAt);
    return moved;
  }

  /** A slot was just taken on a charger a walk-in is using: tells both when the walk-in has to stop. Never fails the booking. */
  private async warnWalkIn(stationId: ObjectId, chargerIndex: number, startsAt: Date): Promise<void> {
    try {
      const walkIn = await this.walkInRepository?.findOccupyingCharger(stationId, chargerIndex);
      if (!walkIn) return;
      const message = `${walkIn.stationName}: ${walkIn.chargerId ?? "the charger"} is booked from ${istText(startsAt)}. The walk-in has to stop by then.`;
      for (const userId of [walkIn.ownerId.toString(), walkIn.userId.toString()]) await this.notificationsService.notify(userId, BOOKING_MESSAGES.NOTIFY_WALK_IN_STOP_BY_TITLE, message);
    } catch (e) {
      this.logger.warn(`Could not tell a walk-in about a new booking: ${failureReason(e)}`);
    }
  }

  /** True while a walk-in holds this charger. */
  async walkInOn(stationId: ObjectId, chargerIndex: number): Promise<boolean> {
    return !!(await this.walkInRepository?.findOccupyingCharger(stationId, chargerIndex));
  }

  /**
   * The driver cancels a booking the station has not confirmed yet, which takes effect at once. It is possible for as long
   * as the station can still answer: until the slot starts, or for a slot booked while running, until it ends. A confirmed
   * booking is the station's to cancel.
   * - FREE_CANCEL_HOURS or more before the slot: everything paid is refunded.
   * - Later than that: the booking fee is not refunded and goes to the station. Anything else paid up front comes back.
   */
  async cancel(userId: string, bookingId: string): Promise<IBooking> {
    const booking = await this.bookingRepository.findOwned(userId, bookingId);
    if (!booking) throw new AppError(BOOKING_MESSAGES.NOT_FOUND, HttpStatus.NOT_FOUND, ERROR_CODES.NOT_FOUND);
    if (booking.status === "cancelled") throw new AppError(BOOKING_MESSAGES.ALREADY_CANCELLED, HttpStatus.BAD_REQUEST, ERROR_CODES.VALIDATION);
    if (booking.status !== "pending" && booking.status !== "confirmed") throw new AppError(BOOKING_MESSAGES.CANNOT_CANCEL, HttpStatus.BAD_REQUEST, ERROR_CODES.VALIDATION);
    if (booking.status === "confirmed") throw new AppError(BOOKING_MESSAGES.CONFIRMED_NOT_CANCELLABLE, HttpStatus.CONFLICT, ERROR_CODES.VALIDATION);
    if (answerDeadline(booking).getTime() <= Date.now()) throw new AppError(BOOKING_MESSAGES.STARTED, HttpStatus.BAD_REQUEST, ERROR_CODES.VALIDATION);

    const late = booking.startsAt.getTime() - Date.now() < FREE_CANCEL_HOURS * HOUR_MS;
    const { feePaise, energyPaise } = paidParts(booking);
    const closed = await this.close(booking, {
      status: "cancelled",
      note: late ? LATE_CANCEL_NOTE : DRIVER_CANCEL_NOTE,
      // Only while still unanswered: if the station confirms at the same moment, its confirmation stands.
      from: ["pending"],
      refundPaise: late ? energyPaise : booking.amountPaise,
      keepPaise: late ? feePaise : 0,
      refundNote: late ? WALLET_MESSAGES.REFUND_ENERGY_ONLY_NOTE : WALLET_MESSAGES.REFUND_CANCELLED_NOTE,
    });
    if (!closed) throw new AppError(BOOKING_MESSAGES.CANNOT_CANCEL, HttpStatus.CONFLICT, ERROR_CODES.VALIDATION);
    if (closed.ownerId) {
      await this.notificationsService.notify(
        closed.ownerId.toString(),
        BOOKING_MESSAGES.NOTIFY_CANCELLED_TITLE,
        `${closed.carLabel} cancelled ${closed.chargerId ?? "the slot"} at ${closed.stationName} on ${istText(closed.startsAt)}.${late ? " It was a late cancellation, so you keep the booking fee." : ""}`,
      );
    }
    return closed;
  }

  /**
   * The owner's answer to a late cancellation request.
   * - Approved: cancelled, and everything is refunded.
   * - Rejected: cancelled, the energy is refunded, and the booking fee goes to the station.
   * `auto` is set when nobody answered before the slot began; that counts as approved.
   */
  async decideCancellation(booking: IBooking, decision: "approved" | "rejected", note?: string, auto = false): Promise<IBooking | null> {
    const { feePaise, energyPaise } = paidParts(booking);
    const approved = decision === "approved";
    const closed = await this.close(booking, {
      status: "cancelled",
      note: approved
        ? auto
          ? "The station did not answer before the slot started, so the cancellation was approved."
          : "Cancellation approved by the station."
        : "Late cancellation not approved by the station. The booking fee is not refunded.",
      from: ["confirmed"],
      refundPaise: approved ? booking.amountPaise : energyPaise,
      keepPaise: approved ? 0 : feePaise,
      refundNote: approved ? WALLET_MESSAGES.REFUND_CANCELLED_NOTE : WALLET_MESSAGES.REFUND_ENERGY_ONLY_NOTE,
      extra: {
        "cancellationRequest.decision": decision,
        "cancellationRequest.decidedAt": new Date(),
        ...(note ? { "cancellationRequest.decisionNote": note } : {}),
        ...(auto ? { "cancellationRequest.auto": true } : {}),
      },
    });
    if (closed) {
      await this.notificationsService.notify(
        closed.userId.toString(),
        approved ? BOOKING_MESSAGES.NOTIFY_CANCEL_APPROVED_TITLE : BOOKING_MESSAGES.NOTIFY_CANCEL_REJECTED_TITLE,
        approved
          ? `${closed.stationName} approved your cancellation. Your booking fee is back in your wallet.`
          : `${closed.stationName} did not approve your late cancellation${note ? `: ${note}` : "."} The booking fee is not refunded.`,
      );
    }
    return closed;
  }

  /**
   * Charging is finished and the owner has entered the energy delivered. The final cost is that energy at the tariff the
   * driver booked at. The driver is asked to pay it from their wallet, and the session is only completed once they do.
   * If there is nothing to pay (no energy, or an older booking that paid for energy up front), it completes at once.
   */
  async finishSession(booking: IBooking, consumedKwh: number): Promise<IBooking | null> {
    const consumed = Math.round(consumedKwh * 100) / 100;
    const { feePaise, energyPaise: prepaidPaise } = paidParts(booking);
    const consumedPaise = Math.round(consumed * (booking.tariffPaisePerKwh ?? DEFAULT_TARIFF_PAISE_PER_KWH));
    const duePaise = consumedPaise - prepaidPaise;

    if (duePaise > 0) {
      return await this.bookingRepository.transition(booking._id, ["ongoing"], { status: "awaiting_payment", holdsSlot: false, consumedKwh: consumed, consumedPaise, energyDuePaise: duePaise });
    }
    // Nothing to collect. An older booking that paid for energy up front gets the unused part back.
    const refundPaise = -duePaise;
    // What the completion owes is recorded in the same update that completes the booking, so a crash right after it loses
    // nothing: the refund of unused energy to the driver, and the owner's payout. The two sweeps retry them.
    const owesRefund = !!this.energyPaymentService && refundPaise > 0;
    // Only unkeyed (older) bookings ever paid for energy up front, so this is never the keyed fee.
    const owesOwner = !!this.energyPaymentService && !!booking.ownerId && feePaise + consumedPaise > 0;
    const now = new Date();
    const done = await this.bookingRepository.transition(booking._id, ["ongoing"], {
      status: "completed",
      holdsSlot: false,
      completedAt: now,
      consumedKwh: consumed,
      consumedPaise,
      refundedPaise: refundPaise,
      ownerEarnedPaise: feePaise + consumedPaise,
      paymentStatus: paymentStatusFor(refundPaise, booking.amountPaise),
      ...(owesRefund ? { closureRefund: { state: "pending", amountPaise: refundPaise, note: WALLET_MESSAGES.REFUND_UNUSED_NOTE, attempts: 0, nextAttemptAt: now } } : {}),
      ...(owesOwner ? { payout: { state: "pending", grossPaise: feePaise + consumedPaise, attempts: 0, nextAttemptAt: new Date(now.getTime() + PAYOUT_RETRY_BASE_MS) } } : {}),
    });
    if (done && this.energyPaymentService) await this.applyOwed(done);
    else if (done) await this.payOut(done, refundPaise, feePaise + consumedPaise, WALLET_MESSAGES.REFUND_UNUSED_NOTE);
    return done;
  }

  /**
   * The driver pays for the energy from their wallet. Only then is the session completed, and the station is paid the
   * booking fee plus the energy. The wallet never goes below zero: with too little in it, nothing is taken.
   */
  async payForEnergy(userId: string, bookingId: string, expectedAmountPaise?: number): Promise<IBooking> {
    if (this.energyPaymentService) return (await this.energyPaymentService.pay("booking", userId, bookingId, expectedAmountPaise)) as unknown as IBooking;
    const booking = await this.bookingRepository.findOwned(userId, bookingId);
    if (!booking) throw new AppError(BOOKING_MESSAGES.NOT_FOUND, HttpStatus.NOT_FOUND, ERROR_CODES.NOT_FOUND);
    const duePaise = booking.energyDuePaise ?? 0;
    if (booking.status !== "awaiting_payment" || duePaise <= 0) throw new AppError(BOOKING_MESSAGES.NOT_AWAITING_PAYMENT, HttpStatus.CONFLICT, ERROR_CODES.VALIDATION);

    // The older inline path (no engine) honours the amount confirmation too.
    if (expectedAmountPaise !== undefined && expectedAmountPaise !== duePaise) throw new AppError(STUCK_PAYMENT_MESSAGES.AMOUNT_CHANGED, HttpStatus.CONFLICT, ERROR_CODES.AMOUNT_CHANGED);
    const { feePaise } = paidParts(booking);
    const consumedPaise = booking.consumedPaise ?? duePaise;
    // Money first (refused when the balance is short), then the status. If the status already changed, the money goes back.
    const energyPaymentTransactionId = await this.walletClient.pay(userId, duePaise, booking._id, `${WALLET_MESSAGES.ENERGY_CHARGE_NOTE} (${booking.consumedKwh ?? 0} kWh)`);
    const done = await this.bookingRepository.transition(booking._id, ["awaiting_payment"], {
      status: "completed",
      completedAt: new Date(),
      energyPaymentTransactionId,
      refundedPaise: 0,
      ownerEarnedPaise: feePaise + consumedPaise,
      paymentStatus: "paid",
    });
    if (!done) {
      await this.walletClient.refund(userId, duePaise, booking._id, WALLET_MESSAGES.REFUND_UNUSED_NOTE);
      throw new AppError(BOOKING_MESSAGES.NOT_AWAITING_PAYMENT, HttpStatus.CONFLICT, ERROR_CODES.VALIDATION);
    }
    await this.payOut(done, 0, feePaise + consumedPaise, "");
    if (done.ownerId) {
      await this.notificationsService.notify(
        done.ownerId.toString(),
        BOOKING_MESSAGES.NOTIFY_PAID_TITLE,
        `${done.carLabel} paid ${duePaise / 100} rupees for ${done.consumedKwh ?? 0} kWh at ${done.stationName}. The session is complete.`,
      );
    }
    return done;
  }

  /**
   * Closes a booking as cancelled or rejected and settles the money, but only if it is still in one of the expected
   * states. Null when someone else changed it first, so nobody is paid or refunded twice.
   */
  async close(booking: IBooking, o: CloseOptions): Promise<IBooking | null> {
    // An orphan (live, fee already given back) is voided without any refund or payout, and reported as not closable.
    if (await this.voidIfUnfunded(booking)) return null;
    const now = new Date();
    const keepPaise = o.keepPaise ?? 0;
    // A keyed booking's closure returns the whole booking fee or nothing: see assertWholeOrNothing.
    if (booking.clientRequestId) this.assertWholeOrNothing(booking, o);
    // Money the closure owes is recorded in the closing update itself. A keyed booking's refund goes back through the
    // wallet's hold for its key (refundObligation); any other, through a once-only credit for this booking (closureRefund).
    const owesFee = !!booking.clientRequestId && o.refundPaise > 0;
    const owesRefund = !!this.energyPaymentService && !booking.clientRequestId && o.refundPaise > 0;
    // A kept fee pays out in full: what the owner is credited is decided here (netPaise), so no commission is ever taken.
    const owesKept = !!this.energyPaymentService && !!booking.ownerId && keepPaise > 0;
    const closed = await this.bookingRepository.transition(booking._id, o.from, {
      status: o.status,
      holdsSlot: false,
      statusNote: o.note,
      paymentStatus: paymentStatusFor(o.refundPaise, booking.amountPaise),
      refundedPaise: o.refundPaise,
      ownerEarnedPaise: keepPaise,
      ...(o.status === "cancelled" ? { cancelledAt: now } : { rejectedAt: now }),
      // The refund and the kept fee this closure owes are recorded in this same update, so a crash cannot lose either.
      ...(owesFee ? { refundObligation: { state: "pending", amountPaise: o.refundPaise, note: o.refundNote, attempts: 0, nextAttemptAt: now } } : {}),
      ...(owesRefund ? { closureRefund: { state: "pending", amountPaise: o.refundPaise, note: o.refundNote, attempts: 0, nextAttemptAt: now } } : {}),
      ...(owesKept ? { payout: { state: "pending", grossPaise: keepPaise, netPaise: keepPaise, attempts: 0, nextAttemptAt: new Date(now.getTime() + PAYOUT_RETRY_BASE_MS) } } : {}),
      ...(o.extra ?? {}),
    });
    if (!closed) return null;
    if (this.energyPaymentService) {
      await this.applyOwed(closed);
      return closed;
    }
    if (owesFee) {
      // The closure is final and the refund is owed, durably. Applying it now is only the fast path: if it fails the
      // closure still succeeds (so its notification is sent once, by the caller) and the sweep applies the refund.
      await this.settleRefund(closed).catch(() => false);
      await this.payOut(closed, 0, keepPaise, o.refundNote);
      return closed;
    }
    await this.payOut(closed, o.refundPaise, keepPaise, o.refundNote);
    return closed;
  }

  /**
   * Applies now what a closure or completion has just recorded as owed. This is only the fast path: the change is final and
   * the debt durable, so a failure here still reports success (the caller notifies once) and the sweeps apply it later.
   */
  private async applyOwed(booking: IBooking): Promise<void> {
    if (booking.refundObligation?.state === "pending") await this.settleRefund(booking).catch(() => false);
    if (booking.closureRefund?.state === "pending") await this.settleClosureRefund(booking).catch(() => false);
    if (booking.payout?.state === "pending") await this.energyPaymentService!.runPayout("booking", booking._id.toString()).catch(() => undefined);
  }

  /**
   * The invariant behind the refund obligation. Closing a keyed booking returns its whole booking fee or nothing. A partial
   * amount cannot happen: the only closure with a different amount is a rejected late cancellation, which returns the
   * energy prepaid, and a booking made through place() has energyPaise 0 (energy is charged after charging, never up front)
   * and amountPaise equal to the fee. If that ever stops being true, refuse loudly here, before anything is written, instead
   * of crediting an amount the hold-based refund (which gives back the whole fee) could not apply correctly.
   */
  private assertWholeOrNothing(booking: IBooking, o: CloseOptions): void {
    if (o.refundPaise !== 0 && o.refundPaise !== booking.amountPaise) {
      throw new Error(`Unsupported partial refund of ${o.refundPaise} on keyed booking ${booking._id.toString()} (amount ${booking.amountPaise}).`);
    }
  }

  /**
   * Applies a booking's pending refund through the wallet's idempotent refund, then marks it done. Safe to call any number of
   * times and from any number of workers: the wallet credits once (a repeat finds the released entry and credits nothing),
   * and only marking it done comes after. True when the obligation is now done.
   */
  async settleRefund(booking: IBooking): Promise<boolean> {
    const owed = booking.refundObligation;
    if (owed?.state !== "pending" || !booking.clientRequestId) return false;
    const back = await this.walletClient.refundBookingFee(customerIdOf(booking), owed.amountPaise, booking._id, booking.clientRequestId, booking.holdCycle ?? 0, owed.note);
    if (back.status === "refunded") {
      await this.bookingRepository.setRefundTransaction(booking._id, back.transactionId);
      booking.refundTransactionId = back.transactionId;
    }
    // From the sweep, only the worker that holds the claim can mark it done; a stale one changes nothing.
    await this.bookingRepository.completeRefund(booking._id, owed.claimToken);
    return true;
  }

  /**
   * Applies a pending closureRefund: the credit is once-only by its wallet marker, so it is safe from any number of workers
   * and after a crash at any point. Only after it is marked done may the marker be tidied, since until then it is what stops
   * a retry from crediting again.
   */
  async settleClosureRefund(booking: IBooking): Promise<boolean> {
    if (booking.closureRefund?.state !== "pending") return false;
    const userId = customerIdOf(booking);
    const key = closureRefundKey(booking._id.toString());
    // The wallet number first, then a fresh read that says the refund is still owed (see IWallet.markerFloor).
    const seen = await this.walletClient.markerSeq(userId);
    const owed = (await this.bookingRepository.findById(booking._id.toString()))?.closureRefund;
    if (owed?.state !== "pending") return false;
    const transactionId = await this.walletClient.refundOnce(userId, owed.amountPaise, key, booking._id, owed.note, seen);
    if (transactionId === null) return false;
    booking.refundTransactionId = transactionId;
    await this.bookingRepository.setRefundTransaction(booking._id, booking.refundTransactionId);
    if (await this.bookingRepository.completeClosureRefund(booking._id)) await this.walletClient.settleEnergyMarker(userId, key);
    return true;
  }

  /** Moves the money: back to the driver, and to the station's wallet. */
  private async payOut(booking: IBooking, refundPaise: number, earnPaise: number, refundNote: string): Promise<void> {
    if (refundPaise > 0) {
      const refundTransactionId = await this.walletClient.refund(booking.userId.toString(), refundPaise, booking._id, refundNote);
      await this.bookingRepository.setRefundTransaction(booking._id, refundTransactionId);
      booking.refundTransactionId = refundTransactionId;
    }
    if (earnPaise <= 0 || !booking.ownerId) return;
    const ownerId = booking.ownerId.toString();
    // Commission applies to a completed, paid charging session only. A kept fee on a cancellation pays out in full.
    if (this.commissionClient && booking.status === "completed") {
      const split = await this.commissionClient.split(booking, earnPaise);
      if (split.alreadyProcessed) return;
      if (split.record) {
        const note = `${WALLET_MESSAGES.EARNING_NOTE} (after ${split.record.commissionPercent}% platform commission)`;
        const txId = split.netPaise > 0 ? await this.walletClient.earn(ownerId, split.netPaise, booking._id, note) : null;
        await this.commissionClient.markCredited(split.record._id, txId);
        return;
      }
    }
    await this.walletClient.earn(ownerId, earnPaise, booking._id);
  }

  /**
   * Cleans up anything nobody answered before its slot began: a pending booking is rejected and refunded, and an open
   * cancellation request is approved. Runs whenever bookings are read and on a timer (ExpiryReconciler); the queries are
   * indexed. One booking that cannot be closed is recorded and tried again later, and never stops the others.
   */
  async expireStale(onFailure: OnSweepFailure = (f) => logSweepFailure(this.logger, f)): Promise<void> {
    const now = new Date();
    const attempt = async (b: IBooking, run: () => Promise<unknown>): Promise<void> => {
      try {
        await run();
      } catch (e) {
        const attempts = (b.expiryFailure?.attempts ?? 0) + 1;
        const reason = failureReason(e);
        await this.bookingRepository.deferExpiry(b._id, attempts, now, retryDelay(attempts), reason).catch(() => undefined);
        onFailure({ entity: "booking", id: b._id.toString(), obligation: "expiry", attempts, reason });
      }
    };
    for (const b of await this.bookingRepository.findStalePending(now)) {
      if (answerDeadline(b) > now) continue;
      await attempt(b, async () => {
        const closed = await this.close(b, { status: "rejected", note: EXPIRED_NOTE, from: ["pending"], refundPaise: b.amountPaise, refundNote: WALLET_MESSAGES.REFUND_REJECTED_NOTE });
        if (closed) {
          await this.notificationsService.notify(
            closed.userId.toString(),
            BOOKING_MESSAGES.NOTIFY_EXPIRED_TITLE,
            `${closed.stationName} did not confirm your slot in time. The money is back in your wallet.`,
          );
        }
      });
    }
    for (const b of await this.bookingRepository.findStaleCancellationRequests(now)) {
      await attempt(b, () => this.decideCancellation(b, "approved", undefined, true));
    }
  }

  /**
   * Cancels, with a full refund, what is booked or waiting at a station its owner has set offline: pending and confirmed
   * bookings whose slot has not ended, and walk-ins not yet charging. Sessions in progress or awaiting payment are left
   * alone. Only a station that answers as "offline" is touched. Run on a timer; each closure is a conditional update, so
   * running it twice closes nothing twice, and one that fails is logged and tried again on the next pass.
   */
  async cancelForOfflineStations(onFailure: OnSweepFailure = (f) => logSweepFailure(this.logger, f)): Promise<void> {
    const bookings = await this.bookingRepository.findUpcoming(new Date());
    const walkIns = (await this.walkInRepository?.findWaiting()) ?? [];
    const ids = [...new Set([...bookings, ...walkIns].map((x) => x.stationId.toString()))];
    if (ids.length === 0) return;
    const offline = new Set((await this.stationClient.findApprovedByIds(ids)).filter((s) => s.status === "offline").map((s) => s._id.toString()));
    const attempt = async (entity: "booking" | "walk_in", id: string, run: () => Promise<unknown>): Promise<void> => {
      try {
        await run();
      } catch (e) {
        onFailure({ entity, id, obligation: "offline_cancel", attempts: 1, reason: failureReason(e) });
      }
    };
    for (const b of bookings.filter((x) => offline.has(x.stationId.toString()))) {
      await attempt("booking", b._id.toString(), async () => {
        const closed = await this.close(b, {
          status: "cancelled",
          note: STATION_OFFLINE_NOTE,
          from: ["pending", "confirmed"],
          refundPaise: b.amountPaise,
          refundNote: WALLET_MESSAGES.REFUND_CANCELLED_NOTE,
        });
        if (closed) {
          await this.notificationsService.notify(
            closed.userId.toString(),
            BOOKING_MESSAGES.NOTIFY_OFFLINE_TITLE,
            `${closed.stationName} went offline, so your slot on ${istText(closed.startsAt)} is cancelled. The money is back in your wallet.`,
          );
        }
      });
    }
    for (const w of walkIns.filter((x) => offline.has(x.stationId.toString()))) {
      await attempt("walk_in", w._id.toString(), async () => {
        const closed = await this.walkInRepository!.transition(w._id, ["requested", "accepted"], {
          status: "cancelled",
          active: false,
          occupiesCharger: false,
          statusNote: STATION_OFFLINE_NOTE,
          cancelledAt: new Date(),
        });
        if (closed) {
          await this.notificationsService.notify(
            closed.userId.toString(),
            BOOKING_MESSAGES.NOTIFY_OFFLINE_WALK_IN_TITLE,
            `${closed.stationName} went offline, so your walk-in is cancelled. Nothing was charged.`,
          );
        }
      });
    }
  }

  /**
   * The slots a driver could book on one day (IST) at this station with this car. Per compatible charger (or only the one
   * asked for): every hourly slot that passes the same rules as booking (slotStartProblem), is not held by another
   * booking on that charger, and is not an hour this driver already holds anywhere (the per-driver index would refuse
   * it). A snapshot: booking still re-checks everything, and a slot taken in between is refused with SLOT_TAKEN.
   *
   * `date` is YYYY-MM-DD, or "today" / "tomorrow", resolved here on the same India-time clock booking uses, so callers
   * never do time-zone arithmetic of their own. Read-only: it never writes, and does not run expireStale(). Stale
   * bookings (a slot already started) only ever affect past hours, which are never listed.
   */
  async availableSlots(userId: string, stationId: string, carId: string, dateOrDay: string, chargerIndex?: number): Promise<ISlotList> {
    const now = Date.now();
    const date = dateOrDay === "today" ? istYmd(now) : dateOrDay === "tomorrow" ? istYmd(now + DAY_MS) : dateOrDay;
    const day = istDateStart(date);
    if (day === null) throw new AppError(BOOKING_MESSAGES.SLOTS_DATE_INVALID, HttpStatus.BAD_REQUEST, ERROR_CODES.VALIDATION);
    const today = istMidnight(now);
    if (day < today || day > today + BOOKING_WINDOW_DAYS * DAY_MS) throw new AppError(BOOKING_MESSAGES.SLOTS_DATE_RANGE, HttpStatus.BAD_REQUEST, ERROR_CODES.VALIDATION);

    const { station, car } = await this.loadPair(userId, stationId, carId);
    const chargers = chargerIndex !== undefined ? [this.pickCharger(station, car, chargerIndex)] : this.fittingChargers(station, car);

    const from = new Date(day + FIRST_SLOT_HOUR * HOUR_MS);
    const to = new Date(day + (LAST_SLOT_HOUR + 1) * HOUR_MS);
    const driverHeld = new Set((await this.bookingRepository.heldStartsForUser(userId, from, to)).map((d) => d.getTime()));

    const result: ISlotList = { stationId: station._id.toString(), date, chargers: [] };
    for (const { index, connector } of chargers) {
      const taken = new Set((await this.bookingRepository.takenStarts(station._id.toString(), index, from, to)).map((d) => d.getTime()));
      const own = new Set((await this.bookingRepository.heldStartsForUserOnCharger(userId, station._id.toString(), index, from, to)).map((d) => d.getTime()));
      const excluded = { past: 0, beyondWindow: 0, booked: 0, driverBusy: 0 };
      const slots: { startsAt: string; endsAt: string }[] = [];
      const bookedSlots: { startsAt: string; endsAt: string }[] = [];
      for (let hour = FIRST_SLOT_HOUR; hour <= LAST_SLOT_HOUR; hour++) {
        const start = day + hour * HOUR_MS;
        const slot = { startsAt: new Date(start).toISOString(), endsAt: new Date(start + SLOT_MINUTES * 60_000).toISOString() };
        const problem = slotStartProblem(new Date(start), now);
        // A booked slot stays listed until its hour ends, though it can no longer be booked from MIN_LATE_SLOT_MINUTES before then.
        const heldByOther = taken.has(start) && !own.has(start) && start + SLOT_MINUTES * 60_000 > now;
        if (problem === BOOKING_MESSAGES.SLOT_PAST && !heldByOther) excluded.past++;
        else if (problem === BOOKING_MESSAGES.SLOT_WINDOW) excluded.beyondWindow++;
        else if (problem && !heldByOther)
          continue; // never happens: every generated start is on the hour, within opening hours
        else if (heldByOther || taken.has(start) || (start <= now && (await this.chargerInUse(station._id, index)))) {
          excluded.booked++;
          if (!own.has(start)) bookedSlots.push(slot);
        } else if (driverHeld.has(start)) excluded.driverBusy++;
        else slots.push(slot);
      }
      result.chargers.push({
        chargerIndex: index,
        chargerId: chargerIdFor(station, index),
        connectorType: connector.type,
        ...(connector.powerKw !== undefined ? { powerKw: connector.powerKw } : {}),
        current: chargerCurrent(connector.type, connector.powerKw),
        slots,
        bookedSlots,
        excluded,
      });
    }
    return result;
  }

  /** Start times (ISO) already booked on one charger between two moments, and which of them are this driver's own. */
  async takenStarts(userId: string, stationId: string, chargerIndex: number, from: Date, to: Date): Promise<{ starts: string[]; ownStarts: string[] }> {
    if (!isId(stationId) || !(from < to) || to.getTime() - from.getTime() > 2 * 24 * HOUR_MS) {
      throw new AppError(BOOKING_MESSAGES.RANGE_INVALID, HttpStatus.BAD_REQUEST, ERROR_CODES.VALIDATION);
    }
    await this.expireStale();
    const starts = (await this.bookingRepository.takenStarts(stationId, chargerIndex, from, to)).map((d) => d.toISOString());
    // Every slot begins on the hour in India time, which is on the half hour in UTC.
    const offset = SLOT_UTC_OFFSET_MINUTES * 60_000;
    const running = new Date(Math.floor((Date.now() + offset) / HOUR_MS) * HOUR_MS - offset);
    if (running >= from && running < to && !starts.includes(running.toISOString()) && (await this.chargerInUse(new ObjectId(stationId), chargerIndex))) {
      starts.push(running.toISOString());
    }
    const ownStarts = (await this.bookingRepository.heldStartsForUserOnCharger(userId, stationId, chargerIndex, from, to)).map((d) => d.toISOString());
    return { starts, ownStarts };
  }

  /** True while a booked session or a walk-in is on the charger. */
  private async chargerInUse(stationId: ObjectId, chargerIndex: number): Promise<boolean> {
    if (await this.bookingRepository.hasOngoingOnCharger(stationId, chargerIndex, new ObjectId())) return true;
    const walkIns = (await this.walkInRepository?.occupyingAtStations([stationId])) ?? [];
    return walkIns.some((w) => w.chargerIndex === chargerIndex);
  }

  /** When a session must end because somebody else has the charger next. Null while nobody has booked after its slot. */
  async stopBy(booking: IBooking): Promise<Date | null> {
    if (booking.chargerIndex === undefined) return null;
    const next = await this.bookingRepository.takenStarts(booking.stationId.toString(), booking.chargerIndex, booking.endsAt, new Date(booking.endsAt.getTime() + DAY_MS));
    return next.length ? new Date(Math.min(...next.map((d) => d.getTime()))) : null;
  }

  /** Tells the station and the driver, once, when a session runs into the next booking. */
  async noticeOverruns(): Promise<void> {
    const now = new Date();
    for (const b of await this.bookingRepository.findOverrunning(now)) {
      const by = await this.stopBy(b);
      if (!by || by > now || !(await this.bookingRepository.markStopNotice(b._id, now))) continue;
      const message = `${b.stationName}: ${b.chargerId ?? "the charger"} is booked from ${istText(by)}. Stop this charging session now.`;
      for (const userId of [b.ownerId?.toString(), customerIdOf(b)]) {
        if (userId) await this.notificationsService.notify(userId, BOOKING_MESSAGES.NOTIFY_STOP_TITLE, message);
      }
    }
    // A walk-in gives way to a booked slot: when that slot begins, both are told once.
    for (const w of (await this.walkInRepository?.findOccupying()) ?? []) {
      if (w.chargerIndex === undefined) continue;
      const by = await this.bookingRepository.nextHeldStartOnCharger(w.stationId, w.chargerIndex, now);
      if (!by || by > now || !(await this.walkInRepository!.markStopNotice(w._id, now))) continue;
      const message = `${w.stationName}: ${w.chargerId ?? "the charger"} is booked from ${istText(by)}. Stop this walk-in now.`;
      for (const userId of [w.ownerId.toString(), w.userId.toString()]) await this.notificationsService.notify(userId, BOOKING_MESSAGES.NOTIFY_STOP_TITLE, message);
    }
  }

  /** The station's chargers whose connector fits the car, with their place in the station's list. */
  private fittingChargers(station: IStation, car: ICar): { index: number; connector: IStationConnector }[] {
    return station.connectors.map((connector, index) => ({ connector, index })).filter((c) => c.connector.type === car.connectorType);
  }

  /** The charger a booking uses: the one asked for if it fits the car, otherwise the fastest that does. */
  private pickCharger(station: IStation, car: ICar, requested?: number): { index: number; connector: IStationConnector } {
    const fits = this.fittingChargers(station, car);
    if (requested !== undefined) {
      const chosen = fits.find((c) => c.index === requested);
      if (!chosen) throw new AppError(station.connectors[requested] ? BOOKING_MESSAGES.CONNECTOR_MISMATCH : BOOKING_MESSAGES.CHARGER_INVALID, HttpStatus.BAD_REQUEST, ERROR_CODES.VALIDATION);
      return chosen;
    }
    if (fits.length === 0) throw new AppError(BOOKING_MESSAGES.CONNECTOR_MISMATCH, HttpStatus.BAD_REQUEST, ERROR_CODES.VALIDATION);
    return fits.reduce((best, c) => ((c.connector.powerKw ?? -1) > (best.connector.powerKw ?? -1) ? c : best));
  }

  /** The approved station and the driver's car, checked to belong together. */
  private async loadPair(userId: string, stationId: string, carId: string): Promise<{ station: IStation; car: ICar }> {
    const station = await this.stationClient.findApprovedById(stationId);
    if (!station) throw new AppError(BOOKING_MESSAGES.STATION_NOT_FOUND, HttpStatus.NOT_FOUND, ERROR_CODES.NOT_FOUND);
    if (station.status === "offline") throw new AppError(BOOKING_MESSAGES.STATION_OFFLINE, HttpStatus.CONFLICT, ERROR_CODES.STATION_OFFLINE);
    const car = await this.carClient.findOwned(userId, carId);
    if (!car) throw new AppError(CAR_MESSAGES.NOT_FOUND, HttpStatus.NOT_FOUND, ERROR_CODES.NOT_FOUND);
    if (car.batteryKwh === undefined) throw new AppError(BOOKING_MESSAGES.CAR_INCOMPLETE, HttpStatus.BAD_REQUEST, ERROR_CODES.VALIDATION);
    if (!station.connectors.some((c) => c.type === car.connectorType)) {
      throw new AppError(BOOKING_MESSAGES.CONNECTOR_MISMATCH, HttpStatus.BAD_REQUEST, ERROR_CODES.VALIDATION);
    }
    return { station, car };
  }
}
