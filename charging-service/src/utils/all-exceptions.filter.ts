import { type ArgumentsHost, Catch, type ExceptionFilter, HttpException, HttpStatus, Logger } from "@nestjs/common";
import type { Response } from "express";
import { ERROR_CODES } from "../constants/error-codes";
import { COMMON_MESSAGES } from "../constants/messages";
import { AppError } from "./app-error";

/** Turns whatever a request threw into this service's error response. */
@Catch()
export class AllExceptionsFilter implements ExceptionFilter {
  private readonly logger = new Logger(AllExceptionsFilter.name);

  catch(exception: unknown, host: ArgumentsHost): void {
    const response = host.switchToHttp().getResponse<Response>();
    const error = this.toAppError(exception);
    // A stream that has begun can only be cut off.
    if (response.headersSent) return void response.destroy();
    response.status(error.statusCode).set(error.headers).json(error.getResponse());
  }

  private toAppError(exception: unknown): AppError {
    if (exception instanceof AppError) return exception;
    // Nest's own: no such address, or one that cannot be read.
    if (exception instanceof HttpException && exception.getStatus() < 500) return new AppError(COMMON_MESSAGES.NOT_FOUND, HttpStatus.NOT_FOUND, ERROR_CODES.NOT_FOUND);
    // The body parser's.
    const status = (exception as { status?: unknown } | null)?.status;
    if (status === HttpStatus.PAYLOAD_TOO_LARGE) return new AppError(COMMON_MESSAGES.TOO_LARGE, HttpStatus.PAYLOAD_TOO_LARGE, ERROR_CODES.BAD_JSON);
    if (typeof status === "number" && status >= 400 && status < 500) return new AppError(COMMON_MESSAGES.BAD_JSON, HttpStatus.BAD_REQUEST, ERROR_CODES.BAD_JSON);
    // Unexpected: log the detail, tell the client nothing about the internals.
    this.logger.error("Unhandled error", exception);
    return new AppError(COMMON_MESSAGES.INTERNAL, HttpStatus.INTERNAL_SERVER_ERROR, ERROR_CODES.INTERNAL);
  }
}
