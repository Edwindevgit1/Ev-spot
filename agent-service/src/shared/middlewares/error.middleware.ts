import type { NextFunction, Request, Response } from "express";
import { ERROR_CODES } from "../constants/errorCodes.js";
import { AUTH_MESSAGES, COMMON_MESSAGES } from "../constants/messages.js";
import { EvSpotApiError, EvSpotUnavailableError } from "../../modules/evspot/errors.js";
import { StatusCode } from "../constants/statusCode.js";
import { AppError } from "../errors/AppError.js";
import { Logger } from "../utils/logger.js";
import { ResponseHelper } from "../utils/ResponseHelper.js";

export const errorMiddleware = (error: unknown, req: Request, res: Response, _next: NextFunction) => {
  if (error instanceof AppError) {
    return ResponseHelper.error(res, error.statusCode, error.message, error.code, error.errors);
  }

  // The EV Spot server refused or failed a call made for this request.
  if (error instanceof EvSpotApiError) {
    if (error.status === StatusCode.UNAUTHORIZED) return ResponseHelper.error(res, StatusCode.UNAUTHORIZED, AUTH_MESSAGES.NOT_AUTHENTICATED, ERROR_CODES.UNAUTHENTICATED);
    return ResponseHelper.error(res, error.status, error.message, error.code);
  }
  if (error instanceof EvSpotUnavailableError) {
    return ResponseHelper.error(res, StatusCode.SERVICE_UNAVAILABLE, AUTH_MESSAGES.UPSTREAM_UNAVAILABLE, ERROR_CODES.UPSTREAM_UNAVAILABLE);
  }

  // Malformed or oversized JSON body from body-parser.
  if (typeof error === "object" && error && "type" in error) {
    if (error.type === "entity.parse.failed") return ResponseHelper.error(res, StatusCode.BAD_REQUEST, COMMON_MESSAGES.BAD_JSON, ERROR_CODES.BAD_JSON);
    if (error.type === "entity.too.large") return ResponseHelper.error(res, 413, COMMON_MESSAGES.TOO_LARGE, ERROR_CODES.BAD_JSON);
  }

  // Unexpected: log the detail, tell the client nothing about the internals.
  Logger.error("Unhandled error", { err: error, requestId: req.requestId });
  return ResponseHelper.error(res, StatusCode.INTERNAL_SERVER_ERROR, COMMON_MESSAGES.INTERNAL, ERROR_CODES.INTERNAL);
};
