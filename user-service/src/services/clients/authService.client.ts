import { setTimeout as wait } from "node:timers/promises";
import { AUTH_ROUTES, SERVICE_KEY_HEADER } from "@/constants/routes";
import { ERROR_CODES } from "@/constants/errorCodes";
import { USER_MESSAGES } from "@/constants/messages";
import { StatusCode } from "@/constants/statusCode";
import { AppError } from "@/errors/AppError";
import type { IAuthServiceClient } from "@/interfaces/service/clients/IAuthServiceClient";
import { Logger } from "@/utils/logger";
import { traceHeaders } from "@/utils/traceContext";

const TIMEOUT_MS = 3_000;
const RETRY_AFTER_MS = [200, 600];

/** Calls the auth service with the internal service key. */
export class AuthServiceClient implements IAuthServiceClient {
  constructor(
    private _baseUrl: string,
    private _serviceKey: string,
  ) {}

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
      if (delay === undefined) return Logger.error("Could not end an account's sessions in the auth service", { userId, problem });
      await wait(delay);
    }
  }

  async credentials(userId: string): Promise<{ hasPassword: boolean; emailVerified: boolean }> {
    try {
      const res = await fetch(this._baseUrl + AUTH_ROUTES.credentials(userId), { headers: { ...traceHeaders(), [SERVICE_KEY_HEADER]: this._serviceKey }, signal: AbortSignal.timeout(TIMEOUT_MS) });
      if (res.status === StatusCode.NOT_FOUND) return { hasPassword: false, emailVerified: false };
      if (!res.ok) throw new Error(`status ${res.status}`);
      const data = ((await res.json()) as { data?: { hasPassword?: unknown; emailVerified?: unknown } }).data;
      return { hasPassword: data?.hasPassword === true, emailVerified: data?.emailVerified === true };
    } catch (e) {
      Logger.warn("The auth service did not answer about an account's credentials", { userId, reason: (e as Error).message });
      throw new AppError(USER_MESSAGES.UPSTREAM_UNAVAILABLE, StatusCode.SERVICE_UNAVAILABLE, ERROR_CODES.UPSTREAM_UNAVAILABLE);
    }
  }

  /** Null when it worked, otherwise why not. */
  private async tryRevoke(userId: string): Promise<string | null> {
    try {
      const res = await fetch(this._baseUrl + AUTH_ROUTES.REVOKE_SESSIONS, {
        method: "POST",
        headers: { ...traceHeaders(), "content-type": "application/json", [SERVICE_KEY_HEADER]: this._serviceKey },
        body: JSON.stringify({ userId }),
        signal: AbortSignal.timeout(TIMEOUT_MS),
      });
      return res.ok ? null : `status ${res.status}`;
    } catch (e) {
      return (e as Error).name;
    }
  }
}
