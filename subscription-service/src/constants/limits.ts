/** What an owner may do to their plan, all of it counted together. */
export const OWNER_WRITES = { name: "owner-subscription", limit: 60, windowMs: 15 * 60_000 };
/** What an admin may do to a plan's price, and to whether it is on offer. */
export const PLAN_PRICE_LIMIT = { name: "admin-plan-price", limit: 60, windowMs: 15 * 60_000 };
export const PLAN_SWITCH_LIMIT = { name: "admin-plan-enabled", limit: 60, windowMs: 15 * 60_000 };
