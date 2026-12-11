import type { ErrorCode } from "../constants/errorCodes.js";
import { StatusCode } from "../constants/statusCode.js";

/**
 * The one error type for expected failures, as in the EV Spot server.
 * `code` is a stable machine-readable string; `errors` maps field names to messages.
 */
export class AppError extends Error {
  statusCode: number;
  code?: ErrorCode;
  errors?: Record<string, string>;

  constructor(message: string, statusCode: number = StatusCode.BAD_REQUEST, code?: ErrorCode, errors?: Record<string, string>) {
    super(message);
    this.name = "AppError";
    this.statusCode = statusCode;
    this.code = code;
    this.errors = errors;
  }
}
