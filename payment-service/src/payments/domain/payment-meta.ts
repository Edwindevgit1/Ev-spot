/** The one note that says this database holds the platform's plan payments: brought over, or there were none to bring. */
export const READY_ID = "payments-ready";

export const PAYMENT_META_SOURCES = ["import", "fresh"] as const;
export type PaymentMetaSource = (typeof PAYMENT_META_SOURCES)[number];
