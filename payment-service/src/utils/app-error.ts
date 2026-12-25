import { HttpException, HttpStatus } from "@nestjs/common";

/**
 * The one error type services throw for expected failures. As an HttpException, its body is the response as it is.
 * `code` is a stable machine-readable string the frontend can branch on.
 * `errors` maps field names to messages, for form validation.
 * `headers` are set on the response too, such as how long to wait.
 */
export class AppError extends HttpException {
  constructor(
    message: string,
    readonly statusCode: number = HttpStatus.BAD_REQUEST,
    readonly code?: string,
    readonly errors?: Record<string, string>,
    readonly headers: Record<string, string> = {},
  ) {
    super({ success: false, message, ...(code ? { code } : {}), ...(errors ? { errors } : {}) }, statusCode);
  }
}
