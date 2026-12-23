import { ERROR_CODES } from "@/constants/errorCodes";
import { AUTH_MESSAGES } from "@/constants/messages";
import { SERVICE_KEY_HEADER, USER_ROUTES } from "@/constants/routes";
import { StatusCode } from "@/constants/statusCode";
import { AppError } from "@/errors/AppError";
import type { IUserServiceClient } from "@/interfaces/service/user/IUserServiceClient";
import { Logger } from "@/utils/logger";
import { traceHeaders } from "@/utils/traceContext";

const TIMEOUT_MS = 3_000;

/** Calls the user service with the internal service key. */
export class UserServiceClient implements IUserServiceClient {
  constructor(
    private _baseUrl: string,
    private _serviceKey: string,
  ) {}

  async standing(userId: string): Promise<{ blocked: boolean } | null> {
    let res: Response;
    try {
      res = await fetch(this._baseUrl + USER_ROUTES.account(userId), { headers: { ...traceHeaders(), [SERVICE_KEY_HEADER]: this._serviceKey }, signal: AbortSignal.timeout(TIMEOUT_MS) });
    } catch (e) {
      throw this.unavailable((e as Error).name);
    }
    if (res.status === StatusCode.NOT_FOUND) return null;
    if (!res.ok) throw this.unavailable(`status ${res.status}`);
    const account = ((await res.json()) as { data?: { account?: { blocked?: unknown } } }).data?.account;
    if (!account) throw this.unavailable("unexpected answer");
    return { blocked: account.blocked === true };
  }

  private unavailable(reason: string): AppError {
    Logger.warn("The user service did not answer", { reason });
    return new AppError(AUTH_MESSAGES.UPSTREAM_UNAVAILABLE, StatusCode.SERVICE_UNAVAILABLE, ERROR_CODES.UPSTREAM_UNAVAILABLE);
  }
}
