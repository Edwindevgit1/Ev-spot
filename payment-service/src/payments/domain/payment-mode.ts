/**
 * Whether a payment's money was real. "live" is for a payment collected by a real gateway: so far only a top-up with live Razorpay
 * keys has it.
 * A record without a mode predates this field: it is neither, and is never counted as real.
 */
export const PAYMENT_MODES = ["simulated", "live"] as const;
export type PaymentMode = (typeof PAYMENT_MODES)[number];
