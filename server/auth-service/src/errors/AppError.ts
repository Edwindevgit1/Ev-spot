import { StatusCode } from "../constants/statusCode.js";

/**
 * The one error type services throw for expected failures.
 * `code` is a stable machine-readable string the frontend can branch on.
 * `errors` maps field names to messages, for form validation.
 */
export class AppError extends Error {
  statusCode: number;
  code?: string;
  errors?: Record<string, string>;

  constructor(message: string, statusCode: number = StatusCode.BAD_REQUEST, code?: string, errors?: Record<string, string>) {
    super(message);
    this.statusCode = statusCode;
    this.code = code;
    this.errors = errors;
  }
}
