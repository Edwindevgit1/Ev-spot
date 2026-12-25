import type { RateLimitRule } from "../rate-limit/rate-limit.service";

const QUARTER_HOUR_MS = 15 * 60_000;

export const PROFILE_CHANGES: RateLimitRule = { name: "profile", limit: 20, windowMs: QUARTER_HOUR_MS };
export const CAR_ADDS: RateLimitRule = { name: "car-add", limit: 30, windowMs: QUARTER_HOUR_MS };
export const CAR_UPDATES: RateLimitRule = { name: "car-update", limit: 60, windowMs: QUARTER_HOUR_MS };
export const CAR_REMOVALS: RateLimitRule = { name: "car-remove", limit: 60, windowMs: QUARTER_HOUR_MS };

/** What an admin does to accounts. Each action has a count of its own: `adminAction("owners-approve")`. */
export const adminAction = (action: string): RateLimitRule => ({ name: `admin-${action}`, limit: 60, windowMs: QUARTER_HOUR_MS });
