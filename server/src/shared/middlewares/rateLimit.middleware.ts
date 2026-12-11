import type { Request } from "express";
import rateLimit, { ipKeyGenerator } from "express-rate-limit";
import { env } from "../config/env.js";
import { COMMON_MESSAGES } from "../constants/messages.js";
import { ERROR_CODES } from "../constants/errorCodes.js";
import { StatusCode } from "../constants/statusCode.js";
import { AppError } from "../errors/AppError.js";

/**
 * Whose allowance a request uses.
 * - A call from the agent service for a signed-in driver: that driver's own allowance. Every agent call comes from the
 *   agent's one address, so keying those by address would make all drivers share one limit.
 * - Everything else: the client address, exactly as before (express-rate-limit's default key). req.ip honours only the
 *   proxies named in TRUST_PROXY, so a client cannot choose its address with a forged X-Forwarded-For.
 *
 * Counters are kept in this process's memory. That is right for one instance; with several instances behind a load
 * balancer each keeps its own count, so a client could get up to N times the limit. Use a shared store then
 * (express-rate-limit's `store` option, e.g. Redis); the keys above stay the same.
 */
export const rateLimitKey = (req: Request): string => (req.viaAgent && req.user ? `agent-driver:${req.user.userId}` : ipKeyGenerator(req.ip ?? ""));

/** Limits are off in tests, so ordinary tests can repeat requests freely. The rate-limit tests turn them back on. */
let enabledInTests = false;
export const enableRateLimitsForTests = (on = true): void => {
  enabledInTests = on;
};

export const rateLimiter = (limit: number, windowMs: number) =>
  rateLimit({
    windowMs,
    limit,
    standardHeaders: "draft-7",
    legacyHeaders: false,
    skip: () => env.isTest && !enabledInTests,
    keyGenerator: rateLimitKey,
    handler: (_req, _res, next) => next(new AppError(COMMON_MESSAGES.RATE_LIMITED, StatusCode.TOO_MANY_REQUESTS, ERROR_CODES.RATE_LIMITED)),
  });
