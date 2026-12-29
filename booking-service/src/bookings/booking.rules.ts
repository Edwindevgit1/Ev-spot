import type { IBooking, PaymentStatus } from "./domain/booking";

/** How much of what was paid has come back, as a payment status. */
export const paymentStatusFor = (refundedPaise: number, paidPaise: number): PaymentStatus => (refundedPaise >= paidPaise ? "refunded" : refundedPaise > 0 ? "partially_refunded" : "paid");

/** A request to cancel is open until the owner decides. */
export const isCancellationOpen = (b: IBooking): boolean => b.status === "confirmed" && !!b.cancellationRequest?.requestedAt && !b.cancellationRequest?.decision;

/**
 * Until when the station can answer a request: when the slot begins. A booking made for a slot already running has until
 * the slot ends.
 */
export const answerDeadline = (b: IBooking): Date => (b.bookedLate ? b.endsAt : b.startsAt);

/** The booking fee and energy paid up front. Bookings made before the fee existed have all of it as energy. */
export const paidParts = (b: IBooking): { feePaise: number; energyPaise: number } => {
  const feePaise = b.bookingFeePaise ?? 0;
  return { feePaise, energyPaise: b.energyPaise ?? b.amountPaise - feePaise };
};

/** The customer's account id. */
export const customerIdOf = (b: IBooking): string => String(b.userId);

/** Short booking ID shown to drivers and owners, e.g. BKG-1A2B3C4D. */
export const bookingReference = (id: { toString(): string }): string => `BKG-${id.toString().slice(-8).toUpperCase()}`;
