import type { Types } from "mongoose";
import { ERROR_CODES } from "../../../shared/constants/errorCodes.js";
import { BOOKING_MESSAGES, SUBSCRIPTION_MESSAGES, WALLET_MESSAGES } from "../../../shared/constants/messages.js";
import { StatusCode } from "../../../shared/constants/statusCode.js";
import { AppError } from "../../../shared/errors/AppError.js";
import type { StationRepository } from "../../station/repositories/station.repository.js";
import { customerIdOf } from "../mappers/ownerBooking.mapper.js";
import type { IBooking, IssueKind } from "../models/booking.model.js";
import { isCancellationOpen } from "../rules/booking.rules.js";
import type { BookingRepository } from "../repositories/booking.repository.js";
import type { BookingService, Notify } from "./booking.service.js";

const conflict = (message: string) => new AppError(message, StatusCode.CONFLICT, ERROR_CODES.VALIDATION);

/** What a station owner does with the bookings at their own stations. Every call is checked against the owner's stations. */
export class OwnerBookingService {
  constructor(
    private _bookings: BookingRepository,
    private _stations: StationRepository,
    private _bookingService: BookingService,
    private _notify: Notify,
    /** True while the owner has a live subscription. Without one the owner cannot accept bookings or start sessions. */
    private _hasLiveSubscription: (ownerId: string) => Promise<boolean>,
  ) {}

  /** Receiving bookings and starting sessions are restricted without a live subscription. */
  private async assertLiveSubscription(ownerId: string): Promise<void> {
    if (!(await this._hasLiveSubscription(ownerId))) throw new AppError(SUBSCRIPTION_MESSAGES.REQUIRED, StatusCode.FORBIDDEN, ERROR_CODES.SUBSCRIPTION_REQUIRED);
  }

  private async stationIds(ownerId: string): Promise<Types.ObjectId[]> {
    return (await this._stations.findByOwner(ownerId)).map((s) => s._id as Types.ObjectId);
  }

  async list(ownerId: string): Promise<IBooking[]> {
    await this._bookingService.expireStale();
    const ids = await this.stationIds(ownerId);
    return ids.length ? await this._bookings.listForStations(ids) : [];
  }

  async get(ownerId: string, bookingId: string): Promise<IBooking> {
    await this._bookingService.expireStale();
    const ids = await this.stationIds(ownerId);
    const booking = ids.length ? await this._bookings.findForStations(bookingId, ids) : null;
    if (!booking) throw new AppError(BOOKING_MESSAGES.NOT_FOUND, StatusCode.NOT_FOUND, ERROR_CODES.NOT_FOUND);
    return booking;
  }

  /** Accepts a pending reservation. */
  async confirm(ownerId: string, bookingId: string): Promise<IBooking> {
    await this.assertLiveSubscription(ownerId);
    const booking = await this.get(ownerId, bookingId);
    if (booking.status !== "pending") throw conflict(BOOKING_MESSAGES.NOT_PENDING);
    // A booking whose fee was already given back must not be accepted: it is voided instead.
    if (await this._bookingService.voidIfUnfunded(booking)) throw conflict(BOOKING_MESSAGES.NOT_PENDING);
    if (booking.startsAt.getTime() <= Date.now()) throw conflict(BOOKING_MESSAGES.SLOT_ENDED);
    const updated = await this._bookings.transition(booking._id, ["pending"], { status: "confirmed", confirmedAt: new Date() });
    if (!updated) throw conflict(BOOKING_MESSAGES.NOT_PENDING);
    await this._notify(customerIdOf(booking), BOOKING_MESSAGES.NOTIFY_CONFIRMED_TITLE, `${booking.stationName} confirmed ${booking.chargerId ?? "your slot"}.`);
    return await this.get(ownerId, bookingId);
  }

  /** Rejects a pending reservation with a reason. The driver is refunded and told why. */
  async reject(ownerId: string, bookingId: string, reason: string): Promise<IBooking> {
    const booking = await this.get(ownerId, bookingId);
    if (booking.status !== "pending") throw conflict(BOOKING_MESSAGES.NOT_PENDING);
    const closed = await this._bookingService.close(booking, {
      status: "rejected",
      note: reason,
      from: ["pending"],
      // The station turned the booking down, so the driver gets everything back.
      refundPaise: booking.amountPaise,
      refundNote: WALLET_MESSAGES.REFUND_REJECTED_NOTE,
    });
    if (!closed) throw conflict(BOOKING_MESSAGES.NOT_PENDING);
    await this._notify(customerIdOf(booking), BOOKING_MESSAGES.NOTIFY_REJECTED_TITLE, `${booking.stationName}: ${reason} The money is back in your wallet.`);
    return await this.get(ownerId, bookingId);
  }

  /** The car has arrived and charging begins. Allowed any time after confirmation until the slot ends, if the charger is free. */
  async start(ownerId: string, bookingId: string): Promise<IBooking> {
    await this.assertLiveSubscription(ownerId);
    const booking = await this.get(ownerId, bookingId);
    if (booking.status !== "confirmed") throw conflict(BOOKING_MESSAGES.NOT_CONFIRMED);
    if (isCancellationOpen(booking)) throw conflict(BOOKING_MESSAGES.CANCEL_OPEN);
    // The owner starts when the customer actually arrives, even before the slot begins. Only a slot that has ended is too late.
    if (Date.now() >= booking.endsAt.getTime()) throw conflict(BOOKING_MESSAGES.START_ENDED);
    // One session at a time on a charger: an early start must not overlap one still in progress.
    if (booking.chargerIndex !== undefined && (await this._bookings.hasOngoingOnCharger(booking.stationId, booking.chargerIndex, booking._id))) {
      throw conflict(BOOKING_MESSAGES.CHARGER_BUSY);
    }
    const updated = await this._bookings.transition(booking._id, ["confirmed"], { status: "ongoing", startedAt: new Date() });
    if (!updated) throw conflict(BOOKING_MESSAGES.NOT_CONFIRMED);
    await this._notify(customerIdOf(booking), BOOKING_MESSAGES.NOTIFY_STARTED_TITLE, `Charging has started at ${booking.stationName} (${booking.chargerId ?? "charger"}).`);
    return await this.get(ownerId, bookingId);
  }

  /**
   * Ends the charging. The owner enters the energy actually delivered (up to what the car's battery holds). The final cost
   * is that energy at the tariff the driver booked at. The driver is asked to pay it, and the session completes when they do.
   */
  async complete(ownerId: string, bookingId: string, consumedKwh: number): Promise<IBooking> {
    const booking = await this.get(ownerId, bookingId);
    if (booking.status !== "ongoing") throw conflict(BOOKING_MESSAGES.NOT_ONGOING);
    const maxKwh = booking.car?.batteryKwh ?? booking.energyKwh;
    if (!Number.isFinite(consumedKwh) || consumedKwh < 0 || consumedKwh > maxKwh) {
      throw new AppError(BOOKING_MESSAGES.CONSUMED_INVALID, StatusCode.BAD_REQUEST, ERROR_CODES.VALIDATION);
    }
    const done = await this._bookingService.finishSession(booking, consumedKwh);
    if (!done) throw conflict(BOOKING_MESSAGES.NOT_ONGOING);
    if (done.status === "awaiting_payment") {
      await this._notify(
        customerIdOf(booking),
        BOOKING_MESSAGES.NOTIFY_PAY_TITLE,
        `${booking.stationName} delivered ${done.consumedKwh} kWh. Pay ${(done.energyDuePaise ?? 0) / 100} rupees from your wallet to complete the session.`,
      );
    } else {
      await this._notify(customerIdOf(booking), BOOKING_MESSAGES.NOTIFY_COMPLETED_TITLE, `Your charging session at ${booking.stationName} is complete: ${done.consumedKwh} kWh used.`);
    }
    return await this.get(ownerId, bookingId);
  }

  /**
   * The owner cancels a booking they had confirmed, with a reason. The driver is fully refunded and the station earns
   * nothing. If the driver had already asked to cancel, this counts as approving that request.
   */
  async cancel(ownerId: string, bookingId: string, reason: string): Promise<IBooking> {
    const booking = await this.get(ownerId, bookingId);
    if (booking.status !== "confirmed") throw conflict(BOOKING_MESSAGES.OWNER_CANCEL_STATE);
    if (isCancellationOpen(booking)) {
      const approved = await this._bookingService.decideCancellation(booking, "approved", reason);
      if (!approved) throw conflict(BOOKING_MESSAGES.OWNER_CANCEL_STATE);
      return await this.get(ownerId, bookingId);
    }
    const closed = await this._bookingService.close(booking, {
      status: "cancelled",
      note: `Cancelled by the station: ${reason}`,
      from: ["confirmed"],
      refundPaise: booking.amountPaise,
      refundNote: WALLET_MESSAGES.REFUND_CANCELLED_NOTE,
    });
    if (!closed) throw conflict(BOOKING_MESSAGES.OWNER_CANCEL_STATE);
    await this._notify(customerIdOf(booking), BOOKING_MESSAGES.NOTIFY_STATION_CANCEL_TITLE, `${booking.stationName} cancelled your booking: ${reason} Your booking fee is back in your wallet.`);
    return await this.get(ownerId, bookingId);
  }

  /** Approves a late cancellation. The driver is fully refunded. */
  async approveCancellation(ownerId: string, bookingId: string, note?: string): Promise<IBooking> {
    return await this.decide(ownerId, bookingId, "approved", note);
  }

  /** Rejects a late cancellation. The booking fee is kept by the station. */
  async rejectCancellation(ownerId: string, bookingId: string, note?: string): Promise<IBooking> {
    return await this.decide(ownerId, bookingId, "rejected", note);
  }

  private async decide(ownerId: string, bookingId: string, decision: "approved" | "rejected", note?: string): Promise<IBooking> {
    const booking = await this.get(ownerId, bookingId);
    if (booking.status !== "confirmed" || !isCancellationOpen(booking)) throw conflict(BOOKING_MESSAGES.CANCEL_NOT_OPEN);
    const closed = await this._bookingService.decideCancellation(booking, decision, note);
    if (!closed) throw conflict(BOOKING_MESSAGES.CANCEL_NOT_OPEN);
    return await this.get(ownerId, bookingId);
  }

  /** Records a charger malfunction or another problem on a booking, and tells the driver. */
  async reportIssue(ownerId: string, bookingId: string, kind: IssueKind, note: string): Promise<IBooking> {
    const booking = await this.get(ownerId, bookingId);
    const updated = await this._bookings.addIssue(booking._id, ["confirmed", "ongoing", "awaiting_payment", "completed"], { kind, note, reportedAt: new Date() });
    if (!updated) throw conflict(BOOKING_MESSAGES.ISSUE_STATE);
    await this._notify(customerIdOf(booking), BOOKING_MESSAGES.NOTIFY_ISSUE_TITLE, `${booking.stationName}: ${note}`);
    return updated;
  }
}
