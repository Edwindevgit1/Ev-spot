/** How long a plan payment is left to the request that made it before the sweep may finish it. For crash recovery only. */
export const PAYMENT_LEASE_MS = 60_000;

/** What an owner may do about paying for their plan, all of it counted together. */
export const OWNER_WRITES = { name: "owner-subscription", limit: 60, windowMs: 15 * 60_000 };
