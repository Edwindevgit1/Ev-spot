import { setTimeout as wait } from "node:timers/promises";
import { SERVICE_KEY_HEADER } from "../../../../shared/constants/routes.js";
import { Logger } from "../../../../shared/utils/logger.js";
import type { IAuthServiceClient } from "../../interfaces/service/auth/IAuthServiceClient.js";

const TIMEOUT_MS = 3_000;
const RETRY_AFTER_MS = [200, 600];

/** Calls the auth service (auth-service/) with the internal service key. */
export class AuthServiceClient implements IAuthServiceClient {
  constructor(
    private _baseUrl: string,
    private _serviceKey: string,
  ) {}

  /**
   * Tried three times. Failing for good is logged, not thrown: the account is already blocked or demoted by then, and
   * that is what keeps it out (both services read the account on every request, and a blocked one cannot refresh). What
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

  /** Null when it worked, otherwise why not. */
  private async tryRevoke(userId: string): Promise<string | null> {
    try {
      const res = await fetch(`${this._baseUrl}/internal/sessions/revoke`, {
        method: "POST",
        headers: { "content-type": "application/json", [SERVICE_KEY_HEADER]: this._serviceKey },
        body: JSON.stringify({ userId }),
        signal: AbortSignal.timeout(TIMEOUT_MS),
      });
      return res.ok ? null : `status ${res.status}`;
    } catch (e) {
      return (e as Error).name;
    }
  }
}
