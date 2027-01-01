import { API_ROUTES } from "../../../constants/apiRoutes";
import api from "../../../services/api";
import type { ApiEnvelope } from "../../../types/auth.types";
import { parseApiError } from "../../../utils/apiError";
import type { ChargingInfo, PaymentInfo } from "../../../types/sessionStatus.types";

/**
 * pending: waiting for the station. confirmed: accepted. ongoing: charging now. awaiting_payment: charging is done and the
 * driver must pay for the energy. completed: paid and done. cancelled by the driver. rejected by the station. written_off: support
 * closed an unpayable energy payment; nothing more is due.
 */
export type BookingStatus = "pending" | "confirmed" | "ongoing" | "awaiting_payment" | "completed" | "cancelled" | "rejected" | "written_off";

export const BOOKING_STATUS_LABEL: Record<BookingStatus, string> = {
  pending: "Pending",
  confirmed: "Confirmed",
  ongoing: "Ongoing",
  awaiting_payment: "Awaiting payment",
  completed: "Completed",
  cancelled: "Cancelled",
  rejected: "Rejected",
  written_off: "Closed by support",
};

export type PaymentStatus = "paid" | "partially_refunded" | "refunded";
export const PAYMENT_STATUS_LABEL: Record<PaymentStatus, string> = { paid: "Paid", partially_refunded: "Partly refunded", refunded: "Refunded" };

/** A driver's request to cancel within 2 hours of the slot, and the owner's decision. */
export interface Cancellation {
  reason: string;
  requestedAt: string;
  decision?: "approved" | "rejected";
  decidedAt?: string;
  decisionNote?: string;
  /** True when nobody answered before the slot began and it was approved automatically. */
  auto?: boolean;
}

export interface Booking {
  id: string;
  reference: string;
  stationId: string;
  stationName: string;
  stationCode?: string;
  carLabel: string;
  chargerId?: string;
  chargerType?: "AC" | "DC";
  startsAt: string;
  endsAt: string;
  bookedAt: string;
  /** Battery level when booking and the level wanted, in percent. */
  socCurrent?: number;
  socTarget?: number;
  /** The estimated energy needed: battery × (target − current) ÷ 100. */
  energyKwh: number;
  /** The station's price per kWh when booked, in paise. */
  tariffPaisePerKwh: number;
  /** The fixed fee for reserving the slot. */
  bookingFeePaise: number;
  /** The estimated charging cost: estimated energy × tariff. The final cost is on the energy actually delivered. */
  estimatedCostPaise: number;
  /** Paid when booking: the booking fee. */
  amountPaise: number;
  /** What was used, and its price, once the session is completed. */
  consumedKwh?: number;
  consumedPaise?: number;
  /** What the driver has to pay now, while the booking is awaiting payment. */
  energyDuePaise?: number;
  /** Total returned to the driver so far. */
  refundedPaise: number;
  paymentStatus: PaymentStatus;
  status: BookingStatus;
  /** The rejection reason, or who cancelled. */
  statusNote?: string;
  /** Cancelled by this moment, the booking is refunded. After it, the booking fee is not. */
  freeCancelUntil: string;
  cancellation?: Cancellation;
  /** While the station has not confirmed: the driver can cancel until this moment. */
  cancellableUntil?: string;
  /** Which charger of the station, for choosing another slot on it. */
  chargerIndex?: number;
  /** Until this moment the booking can be rescheduled, if it has not been already. */
  rescheduleUntil?: string;
  /** The slot it had before it was rescheduled. */
  rescheduledFrom?: string;
  /** The payment for the energy, worked out by the server. Always sent by this server; optional so an older one still parses. */
  payment?: PaymentInfo;
  /** What the station has recorded about the charging (not live data). */
  charging?: ChargingInfo;
}

/** True while a late cancellation request waits for the owner. */
export const isCancellationOpen = (b: Pick<Booking, "cancellation">): boolean => !!b.cancellation && !b.cancellation.decision;

export interface Quote {
  batteryKwh: number;
  socCurrent: number;
  socTarget: number;
  /** The estimated energy needed: battery × (target − current) ÷ 100. An estimate before charging losses. */
  energyKwh: number;
  /** The station's price per kWh, in paise. */
  tariffPaisePerKwh: number;
  /** Estimated energy × tariff. The final cost is on the energy actually delivered. */
  estimatedCostPaise: number;
  /** About how long that takes at this charger, in minutes. */
  estimatedMinutes?: number;
  bookingFeePaise: number;
  /** Paid now: only the booking fee. */
  amountPaise: number;
  chargerIndex: number;
  chargerId: string;
}

export const getBookings = async (): Promise<Booking[]> => {
  const res = await api.get<ApiEnvelope<{ bookings: Booking[] }>>(API_ROUTES.BOOKINGS);
  return res.data.data!.bookings;
};

/** The battery levels a driver gives, in percent. */
export interface Soc {
  current: number;
  target: number;
}

/** The estimate for a car at a station: energy from the battery levels, priced at the station's tariff. */
export const getQuote = async (stationId: string, carId: string, soc: Soc, chargerIndex?: number): Promise<Quote> => {
  const res = await api.get<ApiEnvelope<Quote>>(API_ROUTES.BOOKING_QUOTE, {
    params: { stationId, carId, socCurrent: soc.current, socTarget: soc.target, ...(chargerIndex !== undefined ? { chargerIndex } : {}) },
  });
  return res.data.data!;
};

/** ISO start times already booked on one charger between two instants, and which of them are the driver's own. */
export const getTakenStarts = async (stationId: string, chargerIndex: number, from: string, to: string): Promise<{ starts: string[]; ownStarts?: string[] }> => {
  const res = await api.get<ApiEnvelope<{ starts: string[]; ownStarts?: string[] }>>(API_ROUTES.BOOKING_TAKEN, { params: { stationId, chargerIndex, from, to } });
  return res.data.data!;
};

/*
 * One key per booking the driver is trying to make, kept until the server has answered it, across closing the dialog and
 * reloading the page. Sending it again cannot take a second fee or make a second booking. Without sessionStorage (blocked,
 * say) it is kept for as long as the page is.
 */
const requestKeys = new Map<string, string>();
const STORE = "evspot.bookingRequest:";

const newKey = (): string => crypto.randomUUID?.() ?? Array.from(crypto.getRandomValues(new Uint8Array(16)), (b) => b.toString(16).padStart(2, "0")).join("");

const keyFor = (details: string): string => {
  let key = requestKeys.get(details);
  try {
    key ??= sessionStorage.getItem(STORE + details) ?? undefined;
  } catch {
    // Kept in memory only.
  }
  key ??= newKey();
  requestKeys.set(details, key);
  try {
    sessionStorage.setItem(STORE + details, key);
  } catch {
    // Kept in memory only.
  }
  return key;
};

const forgetKey = (details: string): void => {
  requestKeys.delete(details);
  try {
    sessionStorage.removeItem(STORE + details);
  } catch {
    // Nothing was stored.
  }
};

/** Statuses of a booking that is over: a replay of one is an old answer, not the booking being asked for now. */
const OVER: BookingStatus[] = ["cancelled", "rejected", "completed", "written_off"];

export const createBooking = async (stationId: string, carId: string, startsAt: string, chargerIndex: number, soc: Soc): Promise<Booking> => {
  const request = { stationId, carId, startsAt, chargerIndex, socCurrent: soc.current, socTarget: soc.target };
  const details = JSON.stringify(Object.values(request));
  const send = async () => (await api.post<ApiEnvelope<{ booking: Booking; replayed?: boolean }>>(API_ROUTES.BOOKINGS, { ...request, clientRequestId: keyFor(details) })).data.data!;

  let answer: Awaited<ReturnType<typeof send>> | null = null;
  try {
    answer = await send();
  } catch (e) {
    // The server closed the key: nothing was booked under it and nothing will be, so asking afresh is safe.
    if (parseApiError(e).code !== "REQUEST_CLOSED") throw e;
  }
  if (!answer || (answer.replayed && OVER.includes(answer.booking.status))) {
    forgetKey(details);
    answer = await send();
  }
  forgetKey(details);
  return answer.booking;
};

/** Cancels a booking at once. The booking fee is refunded only when it is cancelled by `freeCancelUntil`. */
export const cancelBooking = async (id: string): Promise<Booking> => {
  const res = await api.patch<ApiEnvelope<{ booking: Booking }>>(API_ROUTES.bookingCancel(id), {});
  return res.data.data!.booking;
};

/** Moves a booking to another free slot on the same charger. Allowed once, well before the slot. */
export const rescheduleBooking = async (id: string, startsAt: string): Promise<Booking> => {
  const res = await api.patch<ApiEnvelope<{ booking: Booking }>>(API_ROUTES.bookingReschedule(id), { startsAt });
  return res.data.data!.booking;
};

/** The driver pays for the energy used from their wallet. The session is completed once they have. */
export const payBooking = async (id: string, expectedAmountPaise?: number): Promise<Booking> => {
  // The amount the driver was shown: if the station corrected the energy since, the server refuses with AMOUNT_CHANGED and takes nothing.
  const res = await api.patch<ApiEnvelope<{ booking: Booking }>>(API_ROUTES.bookingPay(id), expectedAmountPaise === undefined ? undefined : { expectedAmountPaise });
  return res.data.data!.booking;
};

/** Statuses where the driver still has something to do with a booking. */
const LIVE_BOOKING: BookingStatus[] = ["pending", "confirmed", "ongoing", "awaiting_payment"];
/** The booking the map card shows: one waiting for payment first, then one charging, then the next confirmed or pending slot. */
export const activeBookingOf = (list: Booking[]): Booking | null => {
  const rank: Partial<Record<BookingStatus, number>> = { awaiting_payment: 0, ongoing: 1, confirmed: 2, pending: 3 };
  return (
    list.filter((b) => LIVE_BOOKING.includes(b.status)).sort((a, b) => (rank[a.status] ?? 9) - (rank[b.status] ?? 9) || new Date(a.startsAt).getTime() - new Date(b.startsAt).getTime())[0] ?? null
  );
};
