import { HttpStatus } from "@nestjs/common";
import type { ObjectId } from "bson";
import { paidParts } from "../bookings/booking.rules";
import type { IBooking } from "../bookings/domain/booking";
import { DEFAULT_TARIFF_PAISE_PER_KWH } from "../clients/station/station";
import { ERROR_CODES } from "../constants/error-codes";
import { BOOKING_MESSAGES, STUCK_PAYMENT_MESSAGES, WALKIN_MESSAGES, WALLET_MESSAGES } from "../constants/messages";
import { AppError } from "../utils/app-error";
import type { IWalkIn } from "../walk-ins/domain/walk-in";
import type { PayableSession, SessionKind } from "./domain/payable-session";

/*
 * What differs between a booking and a walk-in when the driver pays for the energy: where the amount due is kept, what completing
 * sets, and what the owner earns. The wording of the history lines and the owner's notice is what each kind used before.
 */

/** What differs between the two kinds of session, and nothing else. */
export interface SessionRules {
  kind: SessionKind;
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
  historyId(s: PayableSession): ObjectId | undefined;
  paidNotice(s: PayableSession, duePaise: number): { title: string; body: string };
}

/** A booking: the energy still due after the ₹30 fee (energyDuePaise); the owner earns the fee plus the energy. */
export const bookingRules: SessionRules = {
  kind: "booking",
  notFoundMessage: BOOKING_MESSAGES.NOT_FOUND,
  notAwaitingMessage: BOOKING_MESSAGES.NOT_AWAITING_PAYMENT,
  dueOf: (s) => (s as unknown as IBooking).energyDuePaise ?? 0,
  amountFilter: (due) => ({ energyDuePaise: due }),
  completionSet: (s, transactionId, due, now) => {
    const b = s as unknown as IBooking;
    return {
      status: "completed",
      completedAt: now,
      energyPaymentTransactionId: transactionId,
      refundedPaise: 0,
      ownerEarnedPaise: paidParts(b).feePaise + (b.consumedPaise ?? due),
      paymentStatus: "paid",
    };
  },
  grossOf: (s, due) => paidParts(s as unknown as IBooking).feePaise + ((s as unknown as IBooking).consumedPaise ?? due),
  kwhOf: (s) => (s as unknown as IBooking).consumedKwh ?? 0,
  batteryKwhOf: (s) => (s as unknown as IBooking).car?.batteryKwh ?? (s as unknown as IBooking).energyKwh,
  priceFor: (s, kwh) => {
    // As finishSession prices it: the energy at the booking's tariff, less any energy paid up front (older bookings).
    const b = s as unknown as IBooking;
    const consumedPaise = Math.round(kwh * (b.tariffPaisePerKwh ?? DEFAULT_TARIFF_PAISE_PER_KWH));
    const duePaise = consumedPaise - paidParts(b).energyPaise;
    return { set: { consumedKwh: kwh, consumedPaise, energyDuePaise: duePaise }, duePaise };
  },
  writeOffOf: (s, now) => {
    const b = s as unknown as IBooking;
    const { feePaise, energyPaise } = paidParts(b);
    // Energy paid up front (bookings from before the fee existed) cannot be settled by a write-off: it would have to be refunded.
    if (energyPaise > 0) throw new AppError(STUCK_PAYMENT_MESSAGES.WRITE_OFF_PREPAID, HttpStatus.CONFLICT, ERROR_CODES.VALIDATION);
    // The ₹30 fee, paid at booking, still goes to the owner (with the normal commission). The energy is never paid out.
    return { set: { status: "written_off", writtenOffAt: now, statusNote: STUCK_PAYMENT_MESSAGES.DRIVER_NOTE_WRITTEN_OFF, ownerEarnedPaise: feePaise }, payoutGrossPaise: b.ownerId ? feePaise : 0 };
  },
  debitNote: (s) => `${WALLET_MESSAGES.ENERGY_CHARGE_NOTE} (${(s as unknown as IBooking).consumedKwh ?? 0} kWh)`,
  historyId: (s) => s._id,
  paidNotice: (s, due) => ({
    title: BOOKING_MESSAGES.NOTIFY_PAID_TITLE,
    body: `${s.carLabel} paid ${due / 100} rupees for ${s.consumedKwh ?? 0} kWh at ${s.stationName}. The session is complete.`,
  }),
};

/** A walk-in: the whole energy cost (consumedPaise), with no fee; the owner earns exactly that. Its wallet lines carry no booking id. */
export const walkInRules: SessionRules = {
  kind: "walk_in",
  notFoundMessage: WALKIN_MESSAGES.NOT_FOUND,
  notAwaitingMessage: WALKIN_MESSAGES.NOT_AWAITING_PAYMENT,
  dueOf: (s) => (s as unknown as IWalkIn).consumedPaise ?? 0,
  amountFilter: (due) => ({ consumedPaise: due }),
  completionSet: (_s, transactionId, due, now) => ({ status: "completed", active: false, completedAt: now, paymentTransactionId: transactionId, ownerEarnedPaise: due }),
  grossOf: (_s, due) => due,
  kwhOf: (s) => (s as unknown as IWalkIn).consumedKwh ?? 0,
  batteryKwhOf: (s) => (s as unknown as IWalkIn).carBatteryKwh,
  priceFor: (s, kwh) => {
    const duePaise = Math.round(kwh * (s as unknown as IWalkIn).tariffPaisePerKwh);
    return { set: { consumedKwh: kwh, consumedPaise: duePaise }, duePaise };
  },
  // A walk-in has no fee and nothing else is owed: a write-off moves no money.
  writeOffOf: (_s, now) => ({
    set: { status: "written_off", active: false, occupiesCharger: false, writtenOffAt: now, statusNote: STUCK_PAYMENT_MESSAGES.DRIVER_NOTE_WRITTEN_OFF },
    payoutGrossPaise: 0,
  }),
  debitNote: (s) => `${WALLET_MESSAGES.ENERGY_CHARGE_NOTE} at ${s.stationName}`,
  historyId: () => undefined,
  paidNotice: (s, due) => ({
    title: "Walk-in paid",
    body: `${s.carLabel} paid ₹${(due / 100).toFixed(2)} for ${s.consumedKwh ?? 0} kWh at ${s.stationName}.`,
  }),
};
