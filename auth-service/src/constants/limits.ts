import type { RateLimitRule } from "../rate-limit/rate-limit.service";

const QUARTER_HOUR_MS = 15 * 60_000;
const HOUR_MS = 60 * 60_000;

export const SIGN_UPS: RateLimitRule = { name: "signup", limit: 10, windowMs: HOUR_MS };
/** Wrong guesses per code are capped in the service; this caps requests per address too. */
export const EMAIL_VERIFICATIONS: RateLimitRule = { name: "verify-email", limit: 20, windowMs: QUARTER_HOUR_MS };
/** The 30-second cooldown is enforced in the service. This limit stops a flood of requests across many emails. */
export const CODE_RESENDS: RateLimitRule = { name: "resend-code", limit: 10, windowMs: QUARTER_HOUR_MS };
export const LOGINS: RateLimitRule = { name: "login", limit: 10, windowMs: QUARTER_HOUR_MS };
/** Stricter than the drivers' and owners' login. */
export const ADMIN_LOGINS: RateLimitRule = { name: "admin-login", limit: 5, windowMs: QUARTER_HOUR_MS };
/** The access token is checked with Google, so this limit only stops floods. */
export const GOOGLE_LOGINS: RateLimitRule = { name: "google", limit: 20, windowMs: QUARTER_HOUR_MS };
export const GOOGLE_SIGN_UPS: RateLimitRule = { name: "google-signup", limit: 10, windowMs: HOUR_MS };
export const FORGOTTEN_PASSWORDS: RateLimitRule = { name: "forgot-password", limit: 10, windowMs: QUARTER_HOUR_MS };
export const RESET_CODE_CHECKS: RateLimitRule = { name: "verify-reset-code", limit: 20, windowMs: QUARTER_HOUR_MS };
export const PASSWORD_RESETS: RateLimitRule = { name: "reset-password", limit: 10, windowMs: QUARTER_HOUR_MS };
export const SET_PASSWORD_CODES: RateLimitRule = { name: "set-password-code", limit: 5, windowMs: QUARTER_HOUR_MS };
export const PASSWORD_SETS: RateLimitRule = { name: "set-password", limit: 10, windowMs: QUARTER_HOUR_MS };
/** Guessing the current password is capped per address. */
export const PASSWORD_CHANGES: RateLimitRule = { name: "change-password", limit: 5, windowMs: QUARTER_HOUR_MS };
