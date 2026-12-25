import type { RateLimitRule } from "../rate-limit/rate-limit.service";

const MINUTE_MS = 60_000;
const QUARTER_HOUR_MS = 15 * MINUTE_MS;

export const BOOKING_CREATES: RateLimitRule = { name: "booking-create", limit: 30, windowMs: QUARTER_HOUR_MS };
export const BOOKING_CANCELS: RateLimitRule = { name: "booking-cancel", limit: 30, windowMs: QUARTER_HOUR_MS };
export const BOOKING_PAYMENTS: RateLimitRule = { name: "booking-pay", limit: 30, windowMs: QUARTER_HOUR_MS };
export const BOOKING_REQUEST_CLOSES: RateLimitRule = { name: "booking-close", limit: 30, windowMs: QUARTER_HOUR_MS };
/** Looked up again whenever the driver changes the day, the car or the charger. */
export const SLOT_LOOKUPS: RateLimitRule = { name: "booking-slots", limit: 120, windowMs: MINUTE_MS };
export const AVAILABILITY_LOOKUPS: RateLimitRule = { name: "availability", limit: 120, windowMs: MINUTE_MS };
/** One count for all that a driver does to walk-ins. */
export const WALK_IN_WRITES: RateLimitRule = { name: "walk-in-writes", limit: 60, windowMs: QUARTER_HOUR_MS };
/** One count for all that an owner does to bookings, and another for walk-ins. */
export const OWNER_BOOKING_WRITES: RateLimitRule = { name: "owner-booking-writes", limit: 120, windowMs: QUARTER_HOUR_MS };
export const OWNER_WALK_IN_WRITES: RateLimitRule = { name: "owner-walk-in-writes", limit: 120, windowMs: QUARTER_HOUR_MS };
export const BOOKING_WRITE_OFFS: RateLimitRule = { name: "write-off-booking", limit: 60, windowMs: QUARTER_HOUR_MS };
export const WALK_IN_WRITE_OFFS: RateLimitRule = { name: "write-off-walk-in", limit: 60, windowMs: QUARTER_HOUR_MS };
