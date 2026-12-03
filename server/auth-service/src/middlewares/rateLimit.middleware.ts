import rateLimit from "express-rate-limit";
import { env } from "../config/env.js";
import { COMMON_MESSAGES } from "../constants/messages.js";
import { ERROR_CODES } from "../constants/errorCodes.js";
import { StatusCode } from "../constants/statusCode.js";
import { AppError } from "../errors/AppError.js";

export const rateLimiter = (limit: number, windowMs: number) =>
  rateLimit({
    windowMs,
    limit,
    standardHeaders: "draft-7",
    legacyHeaders: false,
    skip: () => env.isTest,
    handler: (_req, _res, next) => next(new AppError(COMMON_MESSAGES.RATE_LIMITED, StatusCode.TOO_MANY_REQUESTS, ERROR_CODES.RATE_LIMITED)),
  });
