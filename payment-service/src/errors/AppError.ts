import { StatusCode } from "../constants/statusCode";

/*
 * Next.js bundles the startup code and the routes apart, so one process can hold two copies of this class, and an error
 * made by one has to count for the other: every copy gives its errors the same mark, and checks for that.
 */
const MARK = Symbol.for("evspot.AppError");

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

  static [Symbol.hasInstance](value: unknown): boolean {
    // Subclasses keep the ordinary check.
    if (this !== AppError) return Function.prototype[Symbol.hasInstance].call(this, value);
    return typeof value === "object" && value !== null && MARK in value;
  }
}
Object.defineProperty(AppError.prototype, MARK, { value: true });
