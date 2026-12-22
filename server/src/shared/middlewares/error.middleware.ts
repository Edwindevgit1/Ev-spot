import type { NextFunction, Request, Response } from "express";
import { COMMON_MESSAGES } from "../constants/messages.js";
import { ERROR_CODES } from "../constants/errorCodes.js";
import { StatusCode } from "../constants/statusCode.js";
import { AppError } from "../errors/AppError.js";
import { WalletUnavailableError } from "../../modules/walletLink/wallet.client.js";
import { Logger } from "../utils/logger.js";
import { ResponseHelper } from "../utils/ResponseHelper.js";

export const errorMiddleware = (error: unknown, _req: Request, res: Response, _next: NextFunction) => {
  if (error instanceof AppError) {
    return ResponseHelper.error(res, error.statusCode, error.message, error.code, error.errors);
  }

  // Nothing is lost: what was being done is keyed, so trying again is safe.
  if (error instanceof WalletUnavailableError) {
    Logger.warn("The wallet service did not answer", { reason: error.message });
    return ResponseHelper.error(res, 503, COMMON_MESSAGES.UPSTREAM_UNAVAILABLE, ERROR_CODES.UPSTREAM_UNAVAILABLE);
  }

  // Malformed or oversized JSON body from body-parser.
  if (typeof error === "object" && error && "type" in error) {
    if (error.type === "entity.parse.failed") {
      return ResponseHelper.error(res, StatusCode.BAD_REQUEST, COMMON_MESSAGES.BAD_JSON, ERROR_CODES.BAD_JSON);
    }
    if (error.type === "entity.too.large") {
      return ResponseHelper.error(res, 413, "Request is too large.", ERROR_CODES.BAD_JSON);
    }
  }

  // Unexpected: log the detail, tell the client nothing about the internals.
  Logger.error("Unhandled error", error);
  return ResponseHelper.error(res, StatusCode.INTERNAL_SERVER_ERROR, COMMON_MESSAGES.INTERNAL, ERROR_CODES.INTERNAL);
};
