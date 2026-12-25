import { type ArgumentsHost, Catch, type ExceptionFilter, HttpStatus, Logger } from "@nestjs/common";
import type { Response } from "express";
import { ERROR_CODES } from "../../constants/error-codes";
import { AUTH_MESSAGES } from "../../constants/messages";
import { AppError } from "../../utils/app-error";
import { PaymentUnavailableError } from "./http-payment.client";

/** A request that needs the payment service while it does not answer: try again later, rather than a fault of ours. */
@Catch(PaymentUnavailableError)
export class PaymentUnavailableFilter implements ExceptionFilter<PaymentUnavailableError> {
  private readonly logger = new Logger(PaymentUnavailableFilter.name);

  catch(exception: PaymentUnavailableError, host: ArgumentsHost): void {
    this.logger.warn(exception.message);
    const error = new AppError(AUTH_MESSAGES.UPSTREAM_UNAVAILABLE, HttpStatus.SERVICE_UNAVAILABLE, ERROR_CODES.UPSTREAM_UNAVAILABLE);
    host.switchToHttp().getResponse<Response>().status(error.statusCode).json(error.getResponse());
  }
}
