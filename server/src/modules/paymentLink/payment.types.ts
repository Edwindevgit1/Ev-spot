/*
 * What this server reads of plan money, as the payment service (payment-service/) sends it. Plan payments and the
 * platform's commission are there; nothing here stores or changes them.
 */
/** simulated: pretend money. live: collected. Records from before the mode was stored have none. */
export type PaymentMode = "simulated" | "live";
