import { type ArgumentsHost, Catch, type ExceptionFilter, HttpStatus, Logger } from "@nestjs/common";
import type { Response } from "express";
import { ERROR_CODES } from "../../constants/error-codes";
import { AUTH_MESSAGES } from "../../constants/messages";
import { AppError } from "../../utils/app-error";
import { SubscriptionUnavailableError } from "./http-subscription.client";

/** A request that needs a plan while the subscription service does not answer: try again later, rather than a fault of ours. Nothing is decided meanwhile. */
@Catch(SubscriptionUnavailableError)
export class SubscriptionUnavailableFilter implements ExceptionFilter<SubscriptionUnavailableError> {
  private readonly logger = new Logger(SubscriptionUnavailableFilter.name);

  catch(exception: SubscriptionUnavailableError, host: ArgumentsHost): void {
    this.logger.warn("The subscription service did not answer", { reason: exception.message });
    const error = new AppError(AUTH_MESSAGES.UPSTREAM_UNAVAILABLE, HttpStatus.SERVICE_UNAVAILABLE, ERROR_CODES.UPSTREAM_UNAVAILABLE);
    host.switchToHttp().getResponse<Response>().status(error.statusCode).json(error.getResponse());
  }
}
