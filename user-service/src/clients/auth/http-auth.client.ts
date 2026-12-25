import { setTimeout as wait } from "node:timers/promises";
import { HttpStatus, Injectable, Logger } from "@nestjs/common";
import { ConfigService } from "@nestjs/config";
import type { AllConfigType } from "../../config/config.type";
import { ERROR_CODES } from "../../constants/error-codes";
import { USER_MESSAGES } from "../../constants/messages";
import { AUTH_ROUTES, SERVICE_KEY_HEADER } from "../../constants/routes";
import { AppError } from "../../utils/app-error";
import { traceHeaders } from "../../utils/trace-context";
import { AuthClient } from "./auth.client";

const TIMEOUT_MS = 3_000;
const RETRY_AFTER_MS = [200, 600];

/** Calls the auth service with the internal service key. */
@Injectable()
export class HttpAuthClient extends AuthClient {
  private readonly logger = new Logger(HttpAuthClient.name);
  private readonly baseUrl: string;
  private readonly serviceKey: string;

  constructor(configService: ConfigService<AllConfigType>) {
    super();
    this.baseUrl = configService.getOrThrow("clients.authServiceUrl", { infer: true });
    this.serviceKey = configService.getOrThrow("clients.internalServiceKey", { infer: true });
  }

  /**
   * Tried three times. Failing for good is logged, not thrown: the account is already blocked or demoted by then, and
   * that is what keeps it out (every service reads the account on every request, and a blocked one cannot refresh). What
   * is lost is only that its old sessions work again if the block is lifted before they expire.
   */
  async revokeSessions(userId: string): Promise<void> {
    for (let attempt = 0; ; attempt++) {
      const problem = await this.tryRevoke(userId);
      if (!problem) return;
      const delay = RETRY_AFTER_MS[attempt];
      if (delay === undefined) return this.logger.error("Could not end an account's sessions in the auth service", { userId, problem });
      await wait(delay);
    }
  }

  async credentials(userId: string): Promise<{ hasPassword: boolean; emailVerified: boolean }> {
    try {
      const res = await fetch(this.baseUrl + AUTH_ROUTES.credentials(userId), { headers: { ...traceHeaders(), [SERVICE_KEY_HEADER]: this.serviceKey }, signal: AbortSignal.timeout(TIMEOUT_MS) });
      if (res.status === HttpStatus.NOT_FOUND) return { hasPassword: false, emailVerified: false };
      if (!res.ok) throw new Error(`status ${res.status}`);
      const data = ((await res.json()) as { data?: { hasPassword?: unknown; emailVerified?: unknown } }).data;
      return { hasPassword: data?.hasPassword === true, emailVerified: data?.emailVerified === true };
    } catch (e) {
      this.logger.warn("The auth service did not answer about an account's credentials", { userId, reason: (e as Error).message });
      throw new AppError(USER_MESSAGES.UPSTREAM_UNAVAILABLE, HttpStatus.SERVICE_UNAVAILABLE, ERROR_CODES.UPSTREAM_UNAVAILABLE);
    }
  }

  /** Null when it worked, otherwise why not. */
  private async tryRevoke(userId: string): Promise<string | null> {
    try {
      const res = await fetch(this.baseUrl + AUTH_ROUTES.REVOKE_SESSIONS, {
        method: "POST",
        headers: { ...traceHeaders(), "content-type": "application/json", [SERVICE_KEY_HEADER]: this.serviceKey },
        body: JSON.stringify({ userId }),
        signal: AbortSignal.timeout(TIMEOUT_MS),
      });
      return res.ok ? null : `status ${res.status}`;
    } catch (e) {
      return (e as Error).name;
    }
  }
}
