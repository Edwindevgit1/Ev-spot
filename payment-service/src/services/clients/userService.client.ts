import { ERROR_CODES } from "../../constants/errorCodes";
import { AUTH_MESSAGES } from "../../constants/messages";
import { SERVICE_KEY_HEADER, USER_ROUTES } from "../../constants/routes";
import { StatusCode } from "../../constants/statusCode";
import { AppError } from "../../errors/AppError";
import type { IDashboardAccounts } from "../../interfaces/service/clients/IDashboardSources";
import type { IAccount, IUserServiceClient } from "../../interfaces/service/clients/IUserServiceClient";
import { Logger } from "../../utils/logger";
import { traceHeaders } from "../../utils/traceContext";

const TIMEOUT_MS = 3_000;
/** The user service takes at most this many ids in one call. */
const BATCH = 100;

/** Calls the user service with the internal service key. */
export class UserServiceClient implements IUserServiceClient {
  constructor(
    private _baseUrl: string,
    private _serviceKey: string,
  ) {}

  async account(userId: string): Promise<IAccount | null> {
    const res = await this.call(USER_ROUTES.account(userId));
    if (res.status === StatusCode.NOT_FOUND) return null;
    const account = (await this.data<{ account?: IAccount }>(res)).account;
    if (!account) throw this.unavailable("unexpected answer");
    return account;
  }

  async accounts(userIds: string[]): Promise<IAccount[]> {
    const ids = [...new Set(userIds)];
    const found: IAccount[] = [];
    for (let i = 0; i < ids.length; i += BATCH) {
      const data = await this.data<{ accounts?: IAccount[] }>(await this.call(USER_ROUTES.accounts(ids.slice(i, i + BATCH))));
      if (!data.accounts) throw this.unavailable("unexpected answer");
      found.push(...data.accounts);
    }
    return found;
  }

  async owners(): Promise<IAccount[]> {
    const { accounts } = await this.data<{ accounts?: IAccount[] }>(await this.call(USER_ROUTES.OWNERS));
    if (!accounts) throw this.unavailable("unexpected answer");
    return accounts;
  }

  /** The account figures for the admin dashboard; drivers are counted as new when they registered after `since`. */
  async overview(since: Date): Promise<IDashboardAccounts> {
    const data = await this.data<Partial<IDashboardAccounts>>(await this.call(USER_ROUTES.overview(since)));
    if (!data.recent) throw this.unavailable("unexpected answer");
    return data as IDashboardAccounts;
  }

  private async call(path: string): Promise<Response> {
    try {
      return await fetch(this._baseUrl + path, { headers: { ...traceHeaders(), [SERVICE_KEY_HEADER]: this._serviceKey }, signal: AbortSignal.timeout(TIMEOUT_MS) });
    } catch (e) {
      throw this.unavailable((e as Error).name);
    }
  }

  private async data<T>(res: Response): Promise<T> {
    if (!res.ok) throw this.unavailable(`status ${res.status}`);
    return ((await res.json()) as { data?: T }).data ?? ({} as T);
  }

  private unavailable(reason: string): AppError {
    Logger.warn("The user service did not answer", { reason });
    return new AppError(AUTH_MESSAGES.UPSTREAM_UNAVAILABLE, StatusCode.SERVICE_UNAVAILABLE, ERROR_CODES.UPSTREAM_UNAVAILABLE);
  }
}
