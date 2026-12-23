/*
 * What the booking and wallet services write, for the report to check it by: the fee, the keys money is moved under and the
 * notes of the three kinds of wallet line that only their note tells apart. Kept equal to those services' own constants,
 * whose booking-service tests run this report over what they write.
 */
export const BOOKING_FEE_PAISE = 3000;
export const ENERGY_CHARGE_NOTE = "Energy used";
export const REFUND_UNUSED_NOTE = "Unused energy refunded";

export const energyKey = (sessionId: string): string => `energy:${sessionId}`;
export const debitLineKey = (key: string): string => `${key}#debit`;
/** The refund a booking's cancellation, rejection or completion owes the driver (not the keyed booking fee). One per booking. */
export const closureRefundKey = (bookingId: string): string => `closure:${bookingId}`;
export const creditLineKey = (key: string): string => `${key}#earn`;
