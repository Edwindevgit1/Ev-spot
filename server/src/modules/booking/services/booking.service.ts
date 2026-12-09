import mongoose from "mongoose";
import { ERROR_CODES } from "../../../shared/constants/errorCodes.js";
import { BOOKING_MESSAGES, CAR_MESSAGES, WALLET_MESSAGES } from "../../../shared/constants/messages.js";
import { StatusCode } from "../../../shared/constants/statusCode.js";
import { AppError } from "../../../shared/errors/AppError.js";
import type { ICar } from "../../car/models/car.model.js";
import type { CarRepository } from "../../car/repositories/car.repository.js";
import { DEFAULT_TARIFF_PAISE_PER_KWH, type IStation, type IStationConnector } from "../../station/models/station.model.js";
import type { StationRepository } from "../../station/repositories/station.repository.js";
import type { CommissionService } from "../../subscription/services/commission.service.js";
import type { WalletService } from "../../wallet/services/wallet.service.js";
import {
  BOOKING_FEE_PAISE,
  BOOKING_WINDOW_DAYS,
  chargerCurrent,
  DRIVER_CANCEL_NOTE,
  EXPIRED_NOTE,
  FIRST_SLOT_HOUR,
  FREE_CANCEL_HOURS,
  LAST_SLOT_HOUR,
  PAYMENT_METHOD,
  SLOT_MINUTES,
  SLOT_UTC_OFFSET_MINUTES,
} from "../constants/booking.constants.js";
import type { BookingStatus, IBooking } from "../models/booking.model.js";
import { paidParts, paymentStatusFor } from "../rules/booking.rules.js";
import type { BookingRepository } from "../repositories/booking.repository.js";

const HOUR_MS = 60 * 60 * 1000;
/** Tells a user something. Must not throw. */
export type Notify = (userId: string, title: string, body: string) => Promise<void>;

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

/** E = C × (SOC target − SOC current) ÷ 100: the estimated energy to take the battery from one level to another, to 0.01 kWh. */
export const energyFromSoc = (batteryKwh: number, socCurrent: number, socTarget: number): number => Math.round(batteryKwh * (socTarget - socCurrent)) / 100;

/** The station's price per kWh, in paise. Stations saved before tariffs existed charge the default. */
export const tariffOf = (station: IStation): number => station.tariffPaisePerKwh ?? DEFAULT_TARIFF_PAISE_PER_KWH;

/** Whole minutes to deliver this energy at the charger's power. Undefined when the power is not stated. */
export const chargeMinutes = (energyKwh: number, powerKw?: number): number | undefined => (powerKw !== undefined && powerKw > 0 ? Math.ceil((energyKwh / powerKw) * 60) : undefined);

/** The levels must be 0–100 with the target above the current one. */
const assertSoc = (soc: SocRange): void => {
  const ok = Number.isFinite(soc.current) && Number.isFinite(soc.target) && soc.current >= 0 && soc.target <= 100 && soc.target > soc.current;
  if (!ok) throw new AppError(BOOKING_MESSAGES.SOC_INVALID, StatusCode.BAD_REQUEST, ERROR_CODES.VALIDATION);
};

/** Station code plus the charger number, e.g. EVS-000001-C2. */
export const chargerIdFor = (station: IStation, index: number): string => `${station.code ?? station._id.toString().slice(-6).toUpperCase()}-C${index + 1}`;

/** Slots start on the hour in India time, between FIRST_SLOT_HOUR and LAST_SLOT_HOUR. */
const isValidSlotStart = (start: Date): boolean => {
  const ist = new Date(start.getTime() + SLOT_UTC_OFFSET_MINUTES * 60_000);
  return ist.getUTCMinutes() === 0 && ist.getUTCSeconds() === 0 && ist.getUTCMilliseconds() === 0 && ist.getUTCHours() >= FIRST_SLOT_HOUR && ist.getUTCHours() <= LAST_SLOT_HOUR;
};

/** True when MongoDB refused a write because a unique index was hit. `field` narrows it to one index. */
const isDuplicateKey = (e: unknown, field?: string): boolean => {
  const err = e as { code?: number; keyPattern?: Record<string, unknown> };
  return err.code === 11000 && (field === undefined || err.keyPattern?.[field] !== undefined);
};

const istText = (d: Date): string => d.toLocaleString("en-IN", { weekday: "short", day: "numeric", month: "short", hour: "2-digit", minute: "2-digit", timeZone: "Asia/Kolkata" });

export class BookingService {
  constructor(
    private _bookings: BookingRepository,
    private _wallet: WalletService,
    private _cars: CarRepository,
    private _stations: StationRepository,
    private _notify: Notify,
    /** Takes the platform's commission from a paid charging transaction when the owner is on the commission plan. */
    private _commission?: CommissionService,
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

  async book(userId: string, stationId: string, carId: string, startsAtIso: string, soc: SocRange, chargerIndex?: number): Promise<IBooking> {
    assertSoc(soc);
    const startsAt = new Date(startsAtIso);
    const now = Date.now();
    if (startsAt.getTime() <= now) throw new AppError(BOOKING_MESSAGES.SLOT_PAST, StatusCode.BAD_REQUEST, ERROR_CODES.VALIDATION);
    if (startsAt.getTime() > now + BOOKING_WINDOW_DAYS * 24 * HOUR_MS) throw new AppError(BOOKING_MESSAGES.SLOT_WINDOW, StatusCode.BAD_REQUEST, ERROR_CODES.VALIDATION);
    if (!isValidSlotStart(startsAt)) {
      const onHour = (startsAt.getTime() + SLOT_UTC_OFFSET_MINUTES * 60_000) % HOUR_MS === 0;
      throw new AppError(onHour ? BOOKING_MESSAGES.SLOT_HOURS : BOOKING_MESSAGES.SLOT_NOT_HOUR, StatusCode.BAD_REQUEST, ERROR_CODES.VALIDATION);
    }

    const { station, car } = await this.loadPair(userId, stationId, carId);
    const { index, connector } = this.pickCharger(station, car, chargerIndex);
    // The energy is an estimate from the battery levels. The booking is priced at the station's tariff as it is now.
    const energyKwh = energyFromSoc(car.batteryKwh!, soc.current, soc.target);
    const amountPaise = BOOKING_FEE_PAISE;
    const endsAt = new Date(startsAt.getTime() + SLOT_MINUTES * 60_000);
    const bookingId = new mongoose.Types.ObjectId();
    const chargerId = chargerIdFor(station, index);

    // Money first, so the wallet can never go negative. If the booking cannot be saved, the money goes back.
    const paymentTransactionId = await this._wallet.pay(userId, amountPaise, bookingId);
    try {
      const booking = await this._bookings.create({
        _id: bookingId,
        userId: new mongoose.Types.ObjectId(userId),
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
        chargerId,
        chargerType: chargerCurrent(connector.type, connector.powerKw),
        chargerConnector: connector.type,
        ...(connector.powerKw !== undefined ? { chargerPowerKw: connector.powerKw } : {}),
        startsAt,
        endsAt,
        socCurrent: soc.current,
        socTarget: soc.target,
        energyKwh,
        tariffPaisePerKwh: tariffOf(station),
        bookingFeePaise: BOOKING_FEE_PAISE,
        // Nothing is paid for energy up front. It is charged after charging, on what is used.
        energyPaise: 0,
        amountPaise,
        paymentStatus: "paid",
        paymentMethod: PAYMENT_METHOD,
        paymentTransactionId,
        // The owner confirms or rejects. Until then the slot is held and the money is paid.
        status: "pending",
        holdsSlot: true,
        issues: [],
      });
      await this._notify(
        station.ownerId.toString(),
        BOOKING_MESSAGES.NOTIFY_NEW_TITLE,
        `${car.nickname} wants ${chargerId} at ${station.name} on ${istText(startsAt)}. Confirm or reject it in Bookings.`,
      );
      return booking;
    } catch (e) {
      await this._wallet.refund(userId, amountPaise, bookingId);
      // The driver's own index (userId + hour) refused: they already hold this hour somewhere.
      if (isDuplicateKey(e, "userId")) throw new AppError(BOOKING_MESSAGES.DRIVER_ALREADY_BOOKED, StatusCode.CONFLICT, ERROR_CODES.DRIVER_ALREADY_BOOKED);
      if (isDuplicateKey(e)) throw new AppError(BOOKING_MESSAGES.SLOT_TAKEN, StatusCode.CONFLICT, ERROR_CODES.SLOT_TAKEN);
      throw e;
    }
  }

  async list(userId: string): Promise<IBooking[]> {
    await this.expireStale();
    return await this._bookings.listByUser(userId);
  }

  /**
   * The driver cancels before the slot starts.
   * - Pending (the station has not accepted yet): cancelled, fully refunded.
   * - Confirmed, more than 3 hours before the slot: cancelled, fully refunded.
   * - Confirmed, within 3 hours: needs a reason. The station owner decides, and nothing is refunded until they approve.
   */
  async cancel(userId: string, bookingId: string, reason?: string): Promise<IBooking> {
    const booking = await this._bookings.findOwned(userId, bookingId);
    if (!booking) throw new AppError(BOOKING_MESSAGES.NOT_FOUND, StatusCode.NOT_FOUND, ERROR_CODES.NOT_FOUND);
    if (booking.status === "cancelled") throw new AppError(BOOKING_MESSAGES.ALREADY_CANCELLED, StatusCode.BAD_REQUEST, ERROR_CODES.VALIDATION);
    if (booking.status !== "pending" && booking.status !== "confirmed") throw new AppError(BOOKING_MESSAGES.CANNOT_CANCEL, StatusCode.BAD_REQUEST, ERROR_CODES.VALIDATION);
    if (booking.startsAt.getTime() <= Date.now()) throw new AppError(BOOKING_MESSAGES.STARTED, StatusCode.BAD_REQUEST, ERROR_CODES.VALIDATION);
    if (booking.cancellationRequest?.requestedAt) throw new AppError(BOOKING_MESSAGES.CANCEL_ALREADY_REQUESTED, StatusCode.CONFLICT, ERROR_CODES.VALIDATION);

    const free = booking.status === "pending" || booking.startsAt.getTime() - Date.now() >= FREE_CANCEL_HOURS * HOUR_MS;
    if (!free) return await this.requestCancellation(booking, reason);

    const closed = await this.close(booking, {
      status: "cancelled",
      note: DRIVER_CANCEL_NOTE,
      from: ["pending", "confirmed"],
      refundPaise: booking.amountPaise,
      refundNote: WALLET_MESSAGES.REFUND_CANCELLED_NOTE,
    });
    if (!closed) throw new AppError(BOOKING_MESSAGES.CANNOT_CANCEL, StatusCode.CONFLICT, ERROR_CODES.VALIDATION);
    if (closed.ownerId) {
      await this._notify(
        closed.ownerId.toString(),
        BOOKING_MESSAGES.NOTIFY_CANCELLED_TITLE,
        `${closed.carLabel} cancelled ${closed.chargerId ?? "the slot"} at ${closed.stationName} on ${istText(closed.startsAt)}.`,
      );
    }
    return closed;
  }

  /** A late cancellation: the reason goes to the owner, who approves or rejects it. */
  private async requestCancellation(booking: IBooking, reason?: string): Promise<IBooking> {
    const text = reason?.trim() ?? "";
    if (text.length < 3) throw new AppError(BOOKING_MESSAGES.CANCEL_REASON_REQUIRED, StatusCode.BAD_REQUEST, ERROR_CODES.VALIDATION);
    const updated = await this._bookings.requestCancellation(booking._id, text);
    if (!updated) throw new AppError(BOOKING_MESSAGES.CANCEL_ALREADY_REQUESTED, StatusCode.CONFLICT, ERROR_CODES.VALIDATION);
    if (updated.ownerId) {
      await this._notify(
        updated.ownerId.toString(),
        BOOKING_MESSAGES.NOTIFY_CANCEL_REQUEST_TITLE,
        `${updated.carLabel} asks to cancel ${updated.chargerId ?? "the slot"} at ${updated.stationName} on ${istText(updated.startsAt)}: ${text}`,
      );
    }
    return updated;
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
      await this._notify(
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
      return await this._bookings.transition(booking._id, ["ongoing"], { status: "awaiting_payment", consumedKwh: consumed, consumedPaise, energyDuePaise: duePaise });
    }
    // Nothing to collect. An older booking that paid for energy up front gets the unused part back.
    const refundPaise = -duePaise;
    const done = await this._bookings.transition(booking._id, ["ongoing"], {
      status: "completed",
      completedAt: new Date(),
      consumedKwh: consumed,
      consumedPaise,
      refundedPaise: refundPaise,
      ownerEarnedPaise: feePaise + consumedPaise,
      paymentStatus: paymentStatusFor(refundPaise, booking.amountPaise),
    });
    if (done) await this.payOut(done, refundPaise, feePaise + consumedPaise, WALLET_MESSAGES.REFUND_UNUSED_NOTE);
    return done;
  }

  /**
   * The driver pays for the energy from their wallet. Only then is the session completed, and the station is paid the
   * booking fee plus the energy. The wallet never goes below zero: with too little in it, nothing is taken.
   */
  async payForEnergy(userId: string, bookingId: string): Promise<IBooking> {
    const booking = await this._bookings.findOwned(userId, bookingId);
    if (!booking) throw new AppError(BOOKING_MESSAGES.NOT_FOUND, StatusCode.NOT_FOUND, ERROR_CODES.NOT_FOUND);
    const duePaise = booking.energyDuePaise ?? 0;
    if (booking.status !== "awaiting_payment" || duePaise <= 0) throw new AppError(BOOKING_MESSAGES.NOT_AWAITING_PAYMENT, StatusCode.CONFLICT, ERROR_CODES.VALIDATION);

    const { feePaise } = paidParts(booking);
    const consumedPaise = booking.consumedPaise ?? duePaise;
    // Money first (refused when the balance is short), then the status. If the status already changed, the money goes back.
    const energyPaymentTransactionId = await this._wallet.pay(userId, duePaise, booking._id, `${WALLET_MESSAGES.ENERGY_CHARGE_NOTE} (${booking.consumedKwh ?? 0} kWh)`);
    const done = await this._bookings.transition(booking._id, ["awaiting_payment"], {
      status: "completed",
      completedAt: new Date(),
      energyPaymentTransactionId,
      refundedPaise: 0,
      ownerEarnedPaise: feePaise + consumedPaise,
      paymentStatus: "paid",
    });
    if (!done) {
      await this._wallet.refund(userId, duePaise, booking._id, WALLET_MESSAGES.REFUND_UNUSED_NOTE);
      throw new AppError(BOOKING_MESSAGES.NOT_AWAITING_PAYMENT, StatusCode.CONFLICT, ERROR_CODES.VALIDATION);
    }
    await this.payOut(done, 0, feePaise + consumedPaise, "");
    if (done.ownerId) {
      await this._notify(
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
    const now = new Date();
    const keepPaise = o.keepPaise ?? 0;
    const closed = await this._bookings.transition(booking._id, o.from, {
      status: o.status,
      holdsSlot: false,
      statusNote: o.note,
      paymentStatus: paymentStatusFor(o.refundPaise, booking.amountPaise),
      refundedPaise: o.refundPaise,
      ownerEarnedPaise: keepPaise,
      ...(o.status === "cancelled" ? { cancelledAt: now } : { rejectedAt: now }),
      ...(o.extra ?? {}),
    });
    if (!closed) return null;
    await this.payOut(closed, o.refundPaise, keepPaise, o.refundNote);
    return closed;
  }

  /** Moves the money: back to the driver, and to the station's wallet. */
  private async payOut(booking: IBooking, refundPaise: number, earnPaise: number, refundNote: string): Promise<void> {
    if (refundPaise > 0) {
      const refundTransactionId = await this._wallet.refund(booking.userId.toString(), refundPaise, booking._id, refundNote);
      await this._bookings.setRefundTransaction(booking._id, refundTransactionId);
      booking.refundTransactionId = refundTransactionId;
    }
    if (earnPaise <= 0 || !booking.ownerId) return;
    const ownerId = booking.ownerId.toString();
    // Commission applies to a completed, paid charging session only. A kept fee on a cancellation pays out in full.
    if (this._commission && booking.status === "completed") {
      const split = await this._commission.split(booking, earnPaise);
      if (split.alreadyProcessed) return;
      if (split.record) {
        const note = `${WALLET_MESSAGES.EARNING_NOTE} (after ${split.record.commissionPercent}% platform commission)`;
        const txId = split.netPaise > 0 ? await this._wallet.earn(ownerId, split.netPaise, booking._id, note) : null;
        await this._commission.markCredited(split.record._id, txId);
        return;
      }
    }
    await this._wallet.earn(ownerId, earnPaise, booking._id);
  }

  /**
   * Cleans up anything nobody answered before its slot began: a pending booking is rejected and refunded, and an open
   * cancellation request is approved. Runs whenever bookings are read; the queries are indexed.
   */
  async expireStale(): Promise<void> {
    const now = new Date();
    for (const b of await this._bookings.findStalePending(now)) {
      const closed = await this.close(b, { status: "rejected", note: EXPIRED_NOTE, from: ["pending"], refundPaise: b.amountPaise, refundNote: WALLET_MESSAGES.REFUND_REJECTED_NOTE });
      if (closed) {
        await this._notify(closed.userId.toString(), BOOKING_MESSAGES.NOTIFY_EXPIRED_TITLE, `${closed.stationName} did not confirm your slot in time. The money is back in your wallet.`);
      }
    }
    for (const b of await this._bookings.findStaleCancellationRequests(now)) {
      await this.decideCancellation(b, "approved", undefined, true);
    }
  }

  /** Start times (ISO) already booked on one charger between two moments. */
  async takenStarts(stationId: string, chargerIndex: number, from: Date, to: Date): Promise<string[]> {
    if (!mongoose.isValidObjectId(stationId) || !(from < to) || to.getTime() - from.getTime() > 2 * 24 * HOUR_MS) {
      throw new AppError(BOOKING_MESSAGES.RANGE_INVALID, StatusCode.BAD_REQUEST, ERROR_CODES.VALIDATION);
    }
    await this.expireStale();
    return (await this._bookings.takenStarts(stationId, chargerIndex, from, to)).map((d) => d.toISOString());
  }

  /** The charger a booking uses: the one asked for if it fits the car, otherwise the fastest that does. */
  private pickCharger(station: IStation, car: ICar, requested?: number): { index: number; connector: IStationConnector } {
    const fits = station.connectors.map((connector, index) => ({ connector, index })).filter((c) => c.connector.type === car.connectorType);
    if (requested !== undefined) {
      const chosen = fits.find((c) => c.index === requested);
      if (!chosen) throw new AppError(station.connectors[requested] ? BOOKING_MESSAGES.CONNECTOR_MISMATCH : BOOKING_MESSAGES.CHARGER_INVALID, StatusCode.BAD_REQUEST, ERROR_CODES.VALIDATION);
      return chosen;
    }
    if (fits.length === 0) throw new AppError(BOOKING_MESSAGES.CONNECTOR_MISMATCH, StatusCode.BAD_REQUEST, ERROR_CODES.VALIDATION);
    return fits.reduce((best, c) => ((c.connector.powerKw ?? -1) > (best.connector.powerKw ?? -1) ? c : best));
  }

  /** The approved station and the driver's car, checked to belong together. */
  private async loadPair(userId: string, stationId: string, carId: string): Promise<{ station: IStation; car: ICar }> {
    const station = await this._stations.findApprovedById(stationId);
    if (!station) throw new AppError(BOOKING_MESSAGES.STATION_NOT_FOUND, StatusCode.NOT_FOUND, ERROR_CODES.NOT_FOUND);
    const car = await this._cars.findOwned(userId, carId);
    if (!car) throw new AppError(CAR_MESSAGES.NOT_FOUND, StatusCode.NOT_FOUND, ERROR_CODES.NOT_FOUND);
    if (car.batteryKwh === undefined) throw new AppError(BOOKING_MESSAGES.CAR_INCOMPLETE, StatusCode.BAD_REQUEST, ERROR_CODES.VALIDATION);
    if (!station.connectors.some((c) => c.type === car.connectorType)) {
      throw new AppError(BOOKING_MESSAGES.CONNECTOR_MISMATCH, StatusCode.BAD_REQUEST, ERROR_CODES.VALIDATION);
    }
    return { station, car };
  }
}
