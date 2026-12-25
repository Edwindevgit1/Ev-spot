import { createHash, timingSafeEqual } from "node:crypto";
import { type CanActivate, type ExecutionContext, HttpStatus, Injectable } from "@nestjs/common";
import { ConfigService } from "@nestjs/config";
import type { Request } from "express";
import type { AllConfigType } from "../config/config.type";
import { ERROR_CODES } from "../constants/error-codes";
import { AUTH_MESSAGES } from "../constants/messages";
import { SERVICE_KEY_HEADER } from "../constants/routes";
import { AppError } from "../utils/app-error";

const digest = (value: string): Buffer => createHash("sha256").update(value).digest();

/** Guards /internal/*: only a caller with the shared key (another EV Spot service) gets in. */
@Injectable()
export class ServiceKeyGuard implements CanActivate {
  private readonly expected: Buffer;

  constructor(configService: ConfigService<AllConfigType>) {
    this.expected = digest(configService.getOrThrow("clients.internalServiceKey", { infer: true }));
  }

  canActivate(context: ExecutionContext): boolean {
    const given = context.switchToHttp().getRequest<Request>().headers[SERVICE_KEY_HEADER];
    // Compared as hashes in constant time, so neither the key nor its length can be guessed from the timing.
    if (!timingSafeEqual(digest(String(given ?? "")), this.expected)) throw new AppError(AUTH_MESSAGES.SERVICE_KEY_INVALID, HttpStatus.UNAUTHORIZED, ERROR_CODES.SERVICE_KEY_INVALID);
    return true;
  }
}
