/** How long a plan payment is left to the request that made it before the sweep may finish it. For crash recovery only. */
export const PAYMENT_LEASE_MS = 60_000;

/** What an owner may do about paying for their plan, all of it counted together. */
export const OWNER_WRITES = { name: "owner-subscription", limit: 60, windowMs: 15 * 60_000 };

/** What one top-up may add, in rupees. The same as the wallet service's test top-ups. */
export const MIN_TOPUP_RUPEES = 10;
export const MAX_TOPUP_RUPEES = 10000;
export const TOP_UPS = { name: "topup", limit: 20, windowMs: 15 * 60_000 };
export const TOP_UP_REPORTS = { name: "topup-report", limit: 60, windowMs: 15 * 60_000 };

/** What the gateways may report. */
export const PAYMENT_REPORTS = { name: "payment-webhook", limit: 300, windowMs: 60_000 };
export const TOP_UP_WEBHOOKS = { name: "topup-webhook", limit: 300, windowMs: 60_000 };
