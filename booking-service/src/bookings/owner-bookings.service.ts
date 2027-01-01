import { HttpStatus, Injectable } from "@nestjs/common";
import { StationClient } from "../clients/station/station.client";
import { SubscriptionClient } from "../clients/subscription/subscription.client";
import { ERROR_CODES } from "../constants/error-codes";
import { BOOKING_MESSAGES, SUBSCRIPTION_MESSAGES, WALLET_MESSAGES } from "../constants/messages";
import { NotificationsService } from "../notifications/notifications.service";
import { AppError } from "../utils/app-error";
import type { ObjectId } from "bson";
import { answerDeadline, customerIdOf, isCancellationOpen } from "./booking.rules";
import { BookingsService } from "./bookings.service";
import type { IBooking, IssueKind } from "./domain/booking";
import { BookingRepository } from "./infrastructure/persistence/booking.repository";

const conflict = (message: string) => new AppError(message, HttpStatus.CONFLICT, ERROR_CODES.VALIDATION);

/** What a station owner does with the bookings at their own stations. Every call is checked against the owner's stations. */
import { istText } from "./booking-slots";
import { energyFromSoc } from "./charging-estimate";
@Injectable()
export class OwnerBookingsService {
  constructor(
    private readonly bookingRepository: BookingRepository,
    private readonly stationClient: StationClient,
    private readonly bookingsService: BookingsService,
    private readonly notificationsService: NotificationsService,
    private readonly subscriptionClient: SubscriptionClient,
  ) {}

  /** Receiving bookings and starting sessions are restricted without a live subscription. */
  private async assertLiveSubscription(ownerId: string): Promise<void> {
    if (!(await this.subscriptionClient.ownerSubscribed(ownerId))) throw new AppError(SUBSCRIPTION_MESSAGES.REQUIRED, HttpStatus.FORBIDDEN, ERROR_CODES.SUBSCRIPTION_REQUIRED);
  }

  private async stationIds(ownerId: string): Promise<ObjectId[]> {
    return (await this.stationClient.findByOwner(ownerId)).map((s) => s._id);
  }

  async list(ownerId: string): Promise<IBooking[]> {
    await this.bookingsService.expireStale();
    const ids = await this.stationIds(ownerId);
    return ids.length ? await this.bookingRepository.listForStations(ids) : [];
  }

  async get(ownerId: string, bookingId: string): Promise<IBooking> {
    await this.bookingsService.expireStale();
    const ids = await this.stationIds(ownerId);
    const booking = ids.length ? await this.bookingRepository.findForStations(bookingId, ids) : null;
    if (!booking) throw new AppError(BOOKING_MESSAGES.NOT_FOUND, HttpStatus.NOT_FOUND, ERROR_CODES.NOT_FOUND);
    return booking;
  }

  /** Accepts a pending reservation. */
  async confirm(ownerId: string, bookingId: string): Promise<IBooking> {
    await this.assertLiveSubscription(ownerId);
    const booking = await this.get(ownerId, bookingId);
    if (booking.status !== "pending") throw conflict(BOOKING_MESSAGES.NOT_PENDING);
    // A booking whose fee was already given back must not be accepted: it is voided instead.
    if (await this.bookingsService.voidIfUnfunded(booking)) throw conflict(BOOKING_MESSAGES.NOT_PENDING);
    if (answerDeadline(booking).getTime() <= Date.now()) throw conflict(BOOKING_MESSAGES.SLOT_ENDED);
    const updated = await this.bookingRepository.transition(booking._id, ["pending"], { status: "confirmed", confirmedAt: new Date() });
    if (!updated) throw conflict(BOOKING_MESSAGES.NOT_PENDING);
    await this.notificationsService.notify(customerIdOf(booking), BOOKING_MESSAGES.NOTIFY_CONFIRMED_TITLE, `${booking.stationName} confirmed ${booking.chargerId ?? "your slot"}.`);
    return await this.get(ownerId, bookingId);
  }

  /** Rejects a pending reservation with a reason. The driver is refunded and told why. */
  async reject(ownerId: string, bookingId: string, reason: string): Promise<IBooking> {
    const booking = await this.get(ownerId, bookingId);
    if (booking.status !== "pending") throw conflict(BOOKING_MESSAGES.NOT_PENDING);
    const closed = await this.bookingsService.close(booking, {
      status: "rejected",
      note: reason,
      from: ["pending"],
      // The station turned the booking down, so the driver gets everything back.
      refundPaise: booking.amountPaise,
      refundNote: WALLET_MESSAGES.REFUND_REJECTED_NOTE,
    });
    if (!closed) throw conflict(BOOKING_MESSAGES.NOT_PENDING);
    await this.notificationsService.notify(customerIdOf(booking), BOOKING_MESSAGES.NOTIFY_REJECTED_TITLE, `${booking.stationName}: ${reason} The money is back in your wallet.`);
    return await this.get(ownerId, bookingId);
  }

  /** The car has arrived and charging begins. Allowed any time after confirmation until the slot ends, if the charger is free. */
  async start(ownerId: string, bookingId: string, levels?: { current: number; target: number }): Promise<IBooking> {
    await this.assertLiveSubscription(ownerId);
    const booking = await this.get(ownerId, bookingId);
    if (booking.status !== "confirmed") throw conflict(BOOKING_MESSAGES.NOT_CONFIRMED);
    if (isCancellationOpen(booking)) throw conflict(BOOKING_MESSAGES.CANCEL_OPEN);
    // The owner starts when the customer actually arrives, even before the slot begins. Only a slot that has ended is too late.
    if (Date.now() >= booking.endsAt.getTime()) throw conflict(BOOKING_MESSAGES.START_ENDED);
    // One session at a time on a charger: an early start must not overlap one still in progress.
    if (booking.chargerIndex !== undefined && (await this.bookingRepository.hasOngoingOnCharger(booking.stationId, booking.chargerIndex, booking._id))) {
      throw conflict(BOOKING_MESSAGES.CHARGER_BUSY);
    }
    // A walk-in on the charger has to be finished or cancelled before the booked session can start.
    if (booking.chargerIndex !== undefined && (await this.bookingsService.walkInOn(booking.stationId, booking.chargerIndex))) {
      throw conflict(BOOKING_MESSAGES.WALK_IN_ON_CHARGER);
    }
    // The battery on arrival is often not what the driver gave when booking, so the levels the station enters here replace
    // the booked ones. A booking made without any must get them now. Sending none keeps the booked levels.
    let battery = {};
    if (levels || booking.socCurrent === undefined) {
      const capacity = booking.car?.batteryKwh;
      if (!levels || !(levels.current >= 0 && levels.current < levels.target && levels.target <= 100) || capacity === undefined) {
        throw new AppError(BOOKING_MESSAGES.SOC_INVALID, HttpStatus.BAD_REQUEST, ERROR_CODES.VALIDATION);
      }
      battery = { socCurrent: levels.current, socTarget: levels.target, energyKwh: energyFromSoc(capacity, levels.current, levels.target) };
    }
    const updated = await this.bookingRepository.transition(booking._id, ["confirmed"], { status: "ongoing", startedAt: new Date(), ...battery });
    if (!updated) throw conflict(BOOKING_MESSAGES.NOT_CONFIRMED);
    const by = await this.bookingsService.stopBy(booking);
    const limit = by && by.getTime() === booking.endsAt.getTime() ? ` The next slot is booked, so charging stops by ${istText(by)}.` : "";
    await this.notificationsService.notify(customerIdOf(booking), BOOKING_MESSAGES.NOTIFY_STARTED_TITLE, `Charging has started at ${booking.stationName} (${booking.chargerId ?? "charger"}).${limit}`);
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
      throw new AppError(BOOKING_MESSAGES.CONSUMED_INVALID, HttpStatus.BAD_REQUEST, ERROR_CODES.VALIDATION);
    }
    const done = await this.bookingsService.finishSession(booking, consumedKwh);
    if (!done) throw conflict(BOOKING_MESSAGES.NOT_ONGOING);
    if (done.status === "awaiting_payment") {
      await this.notificationsService.notify(
        customerIdOf(booking),
        BOOKING_MESSAGES.NOTIFY_PAY_TITLE,
        `${booking.stationName} delivered ${done.consumedKwh} kWh. Pay ${(done.energyDuePaise ?? 0) / 100} rupees from your wallet to complete the session.`,
      );
    } else {
      await this.notificationsService.notify(
        customerIdOf(booking),
        BOOKING_MESSAGES.NOTIFY_COMPLETED_TITLE,
        `Your charging session at ${booking.stationName} is complete: ${done.consumedKwh} kWh used.`,
      );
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
      const approved = await this.bookingsService.decideCancellation(booking, "approved", reason);
      if (!approved) throw conflict(BOOKING_MESSAGES.OWNER_CANCEL_STATE);
      return await this.get(ownerId, bookingId);
    }
    const closed = await this.bookingsService.close(booking, {
      status: "cancelled",
      note: `Cancelled by the station: ${reason}`,
      from: ["confirmed"],
      refundPaise: booking.amountPaise,
      refundNote: WALLET_MESSAGES.REFUND_CANCELLED_NOTE,
    });
    if (!closed) throw conflict(BOOKING_MESSAGES.OWNER_CANCEL_STATE);
    await this.notificationsService.notify(
      customerIdOf(booking),
      BOOKING_MESSAGES.NOTIFY_STATION_CANCEL_TITLE,
      `${booking.stationName} cancelled your booking: ${reason} Your booking fee is back in your wallet.`,
    );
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
    const closed = await this.bookingsService.decideCancellation(booking, decision, note);
    if (!closed) throw conflict(BOOKING_MESSAGES.CANCEL_NOT_OPEN);
    return await this.get(ownerId, bookingId);
  }

  /** Records a charger malfunction or another problem on a booking, and tells the driver. */
  async reportIssue(ownerId: string, bookingId: string, kind: IssueKind, note: string): Promise<IBooking> {
    const booking = await this.get(ownerId, bookingId);
    const updated = await this.bookingRepository.addIssue(booking._id, ["confirmed", "ongoing", "awaiting_payment", "completed"], { kind, note, reportedAt: new Date() });
    if (!updated) throw conflict(BOOKING_MESSAGES.ISSUE_STATE);
    await this.notificationsService.notify(customerIdOf(booking), BOOKING_MESSAGES.NOTIFY_ISSUE_TITLE, `${booking.stationName}: ${note}`);
    return updated;
  }
}
