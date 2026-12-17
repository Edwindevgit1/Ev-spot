import { createHash, timingSafeEqual } from "node:crypto";
import type { RequestHandler } from "express";
import { ERROR_CODES } from "../constants/errorCodes.js";
import { AUTH_MESSAGES } from "../constants/messages.js";
import { SERVICE_KEY_HEADER } from "../constants/routes.js";
import { StatusCode } from "../constants/statusCode.js";
import { AppError } from "../errors/AppError.js";

const digest = (value: string): Buffer => createHash("sha256").update(value).digest();

/** Guards /internal/*: only another EV Spot service, which has the shared key, gets in. Compared in constant time. */
export const internalServiceOnly = (serviceKey: string): RequestHandler => {
  const expected = digest(serviceKey);
  return (req, _res, next) => {
    if (timingSafeEqual(digest(req.get(SERVICE_KEY_HEADER) ?? ""), expected)) return next();
    next(new AppError(AUTH_MESSAGES.AGENT_KEY_INVALID, StatusCode.UNAUTHORIZED, ERROR_CODES.SERVICE_KEY_INVALID));
  };
};
