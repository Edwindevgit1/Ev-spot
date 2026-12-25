import { HttpStatus, Injectable, Logger } from "@nestjs/common";
import { ConfigService } from "@nestjs/config";
import type { AllConfigType } from "../../config/config.type";
import { ERROR_CODES } from "../../constants/error-codes";
import { AUTH_MESSAGES } from "../../constants/messages";
import { SERVICE_KEY_HEADER, USER_ROUTES } from "../../constants/routes";
import { AppError } from "../../utils/app-error";
import { traceHeaders } from "../../utils/trace-context";
import { UserClient } from "./user.client";

const TIMEOUT_MS = 3_000;

/** Calls the user service with the internal service key. */
@Injectable()
export class HttpUserClient extends UserClient {
  private readonly logger = new Logger(HttpUserClient.name);
  private readonly baseUrl: string;
  private readonly serviceKey: string;

  constructor(configService: ConfigService<AllConfigType>) {
    super();
    this.baseUrl = configService.getOrThrow("clients.userServiceUrl", { infer: true });
    this.serviceKey = configService.getOrThrow("clients.internalServiceKey", { infer: true });
  }

  async standing(userId: string): Promise<{ blocked: boolean } | null> {
    let res: Response;
    try {
      res = await fetch(this.baseUrl + USER_ROUTES.account(userId), { headers: { ...traceHeaders(), [SERVICE_KEY_HEADER]: this.serviceKey }, signal: AbortSignal.timeout(TIMEOUT_MS) });
    } catch (e) {
      throw this.unavailable((e as Error).name);
    }
    if (res.status === HttpStatus.NOT_FOUND) return null;
    if (!res.ok) throw this.unavailable(`status ${res.status}`);
    const account = ((await res.json()) as { data?: { account?: { blocked?: unknown } } }).data?.account;
    if (!account) throw this.unavailable("unexpected answer");
    return { blocked: account.blocked === true };
  }

  private unavailable(reason: string): AppError {
    this.logger.warn("The user service did not answer", { reason });
    return new AppError(AUTH_MESSAGES.UPSTREAM_UNAVAILABLE, HttpStatus.SERVICE_UNAVAILABLE, ERROR_CODES.UPSTREAM_UNAVAILABLE);
  }
}
