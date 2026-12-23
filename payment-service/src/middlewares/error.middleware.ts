import type { NextResponse } from "next/server";
import { ERROR_CODES } from "../constants/errorCodes";
import { AUTH_MESSAGES, COMMON_MESSAGES } from "../constants/messages";
import { StatusCode } from "../constants/statusCode";
import { AppError } from "../errors/AppError";
import { Logger } from "../utils/logger";
import { ResponseHelper } from "../utils/ResponseHelper";

/** An error that also sets response headers, such as how long to wait, or cookies to clear. */
export class ResponseError extends AppError {
  constructor(
    cause: AppError,
    readonly decorate: (res: NextResponse) => void,
  ) {
    super(cause.message, cause.statusCode, cause.code, cause.errors);
  }
}

export const errorMiddleware = (error: unknown): NextResponse => {
  if (error instanceof AppError) {
    const res = ResponseHelper.error(error.statusCode, error.message, error.code, error.errors);
    // Not `instanceof`: the error may come from another copy of this module (see errors/AppError.ts).
    (error as Partial<ResponseError>).decorate?.(res);
    return res;
  }
  // Nothing is lost: every wallet operation is keyed, and the payment stays open to be finished. By name: see errors/AppError.ts.
  if ((error as Error | null)?.name === "WalletUnavailableError") {
    Logger.warn("The wallet service did not answer", { reason: (error as Error).message });
    return ResponseHelper.error(StatusCode.SERVICE_UNAVAILABLE, AUTH_MESSAGES.UPSTREAM_UNAVAILABLE, ERROR_CODES.UPSTREAM_UNAVAILABLE);
  }
  // Nothing is decided without it: a payment stays open, and is finished once it answers.
  if ((error as Error | null)?.name === "SubscriptionUnavailableError") {
    Logger.warn("The subscription service did not answer", { reason: (error as Error).message });
    return ResponseHelper.error(StatusCode.SERVICE_UNAVAILABLE, AUTH_MESSAGES.UPSTREAM_UNAVAILABLE, ERROR_CODES.UPSTREAM_UNAVAILABLE);
  }
  // Unexpected: log the detail, tell the client nothing about the internals.
  Logger.error("Unhandled error", error);
  return ResponseHelper.error(StatusCode.INTERNAL_SERVER_ERROR, COMMON_MESSAGES.INTERNAL, ERROR_CODES.INTERNAL);
};
