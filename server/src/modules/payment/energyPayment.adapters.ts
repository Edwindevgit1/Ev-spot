import type { Model } from "mongoose";
import { ERROR_CODES } from "../../shared/constants/errorCodes.js";
import { BOOKING_MESSAGES, STUCK_PAYMENT_MESSAGES, WALKIN_MESSAGES, WALLET_MESSAGES } from "../../shared/constants/messages.js";
import { StatusCode } from "../../shared/constants/statusCode.js";
import { AppError } from "../../shared/errors/AppError.js";
import { DEFAULT_TARIFF_PAISE_PER_KWH } from "../station/models/station.model.js";
import { paidParts } from "../booking/rules/booking.rules.js";
import { Booking, type IBooking } from "../booking/models/booking.model.js";
import { WalkIn, type IWalkIn } from "../walkin/models/walkIn.model.js";
import type { PayableSession, SessionAdapter } from "./energyPayment.service.js";

/*
 * What differs between a booking and a walk-in when the driver pays for the energy: where the amount due is kept, what completing
 * sets, and what the owner earns. The wording of the history lines and the owner's notice is what each kind used before.
 */

/** A booking: the energy still due after the ₹30 fee (energyDuePaise); the owner earns the fee plus the energy. */
export const bookingAdapter: SessionAdapter = {
  kind: "booking",
  model: Booking as unknown as Model<PayableSession>,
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
    if (energyPaise > 0) throw new AppError(STUCK_PAYMENT_MESSAGES.WRITE_OFF_PREPAID, StatusCode.CONFLICT, ERROR_CODES.VALIDATION);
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
export const walkInAdapter: SessionAdapter = {
  kind: "walk_in",
  model: WalkIn as unknown as Model<PayableSession>,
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
