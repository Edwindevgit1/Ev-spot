import type { RequestHandler } from "express";
import rateLimit, { ipKeyGenerator } from "express-rate-limit";
import { ERROR_CODES } from "../constants/errorCodes.js";
import { COMMON_MESSAGES } from "../constants/messages.js";
import { StatusCode } from "../constants/statusCode.js";
import { AppError } from "../errors/AppError.js";

/*
 * Counters are kept in this process's memory. That is right for one instance; with several instances each keeps its own
 * count, so use a shared store then (express-rate-limit's `store` option, e.g. Redis). The keys stay the same.
 */
const handler: RequestHandler = (_req, _res, next) => next(new AppError(COMMON_MESSAGES.RATE_LIMITED, StatusCode.TOO_MANY_REQUESTS, ERROR_CODES.RATE_LIMITED));

/**
 * Per client address. Used in front of authentication, to cap how often one address can make this service call the
 * EV Spot server's /auth/me. req.ip honours X-Forwarded-For only from the proxies in TRUST_PROXY, so a client cannot
 * pick its own address with a forged header.
 */
export const ipRateLimiter = (limit: number, windowMs: number, enabled: boolean): RequestHandler =>
  rateLimit({ windowMs, limit, standardHeaders: "draft-7", legacyHeaders: false, skip: () => !enabled, handler, keyGenerator: (req) => ipKeyGenerator(req.ip ?? "") });

/**
 * Per signed-in driver. Use after authenticateDriver: the key is the account id the EV Spot server verified, so every
 * driver has their own allowance, however many drivers share one address (or one proxy).
 */
export const driverRateLimiter = (limit: number, windowMs: number, enabled: boolean): RequestHandler =>
  rateLimit({
    windowMs,
    limit,
    standardHeaders: "draft-7",
    legacyHeaders: false,
    skip: () => !enabled,
    handler,
    keyGenerator: (req) => (req.driver ? `driver:${req.driver.userId}` : `ip:${ipKeyGenerator(req.ip ?? "")}`),
  });
