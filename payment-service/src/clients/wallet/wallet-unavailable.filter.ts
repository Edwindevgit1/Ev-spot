import { type ArgumentsHost, Catch, type ExceptionFilter, HttpStatus, Logger } from "@nestjs/common";
import type { Response } from "express";
import { ERROR_CODES } from "../../constants/error-codes";
import { AUTH_MESSAGES } from "../../constants/messages";
import { AppError } from "../../utils/app-error";
import { WalletUnavailableError } from "./http-wallet.client";

/** A request that needs the wallet while it does not answer: try again later, rather than a fault of ours. What was begun is finished by the sweep. */
@Catch(WalletUnavailableError)
export class WalletUnavailableFilter implements ExceptionFilter<WalletUnavailableError> {
  private readonly logger = new Logger(WalletUnavailableFilter.name);

  catch(exception: WalletUnavailableError, host: ArgumentsHost): void {
    this.logger.warn("The wallet service did not answer", { reason: exception.message });
    const error = new AppError(AUTH_MESSAGES.UPSTREAM_UNAVAILABLE, HttpStatus.SERVICE_UNAVAILABLE, ERROR_CODES.UPSTREAM_UNAVAILABLE);
    host.switchToHttp().getResponse<Response>().status(error.statusCode).json(error.getResponse());
  }
}
