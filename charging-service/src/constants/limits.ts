import type { RateLimitRule } from "../rate-limit/rate-limit.service";

/** What chargers send, all of it together: many can stand behind one address. */
export const CHARGER_REPORTS: RateLimitRule = { name: "charger", limit: 1200, windowMs: 60_000 };
/** The web app asks every few seconds while a session is on screen. */
export const PROGRESS_READS: RateLimitRule = { name: "progress", limit: 600, windowMs: 60_000 };
