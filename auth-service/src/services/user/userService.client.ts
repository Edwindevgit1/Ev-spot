import { ERROR_CODES } from "@/constants/errorCodes";
import { AUTH_MESSAGES } from "@/constants/messages";
import { SERVICE_KEY_HEADER, USER_ROUTES } from "@/constants/routes";
import { StatusCode } from "@/constants/statusCode";
import type { IAccountDTO, ICreateAccountDTO } from "@/dtos/account.dto";
import { AppError } from "@/errors/AppError";
import type { IUserServiceClient } from "@/interfaces/service/user/IUserServiceClient";
import { Logger } from "@/utils/logger";
import { traceHeaders } from "@/utils/traceContext";

const TIMEOUT_MS = 3_000;

/** Calls the user service with the internal service key. Every sign-in reads the account through here. */
export class UserServiceClient implements IUserServiceClient {
  constructor(
    private _baseUrl: string,
    private _serviceKey: string,
  ) {}

  async create(data: ICreateAccountDTO): Promise<IAccountDTO> {
    const account = await this.call(USER_ROUTES.ACCOUNTS, { method: "POST", body: JSON.stringify(data) });
    if (!account) throw this.unavailable("no account in the answer");
    return account;
  }

  async getById(userId: string): Promise<IAccountDTO | null> {
    return await this.call(USER_ROUTES.account(userId));
  }

  /** The account in the answer, or null for 404. */
  private async call(path: string, init: RequestInit = {}): Promise<IAccountDTO | null> {
    let res: Response;
    try {
      res = await fetch(this._baseUrl + path, {
        ...init,
        headers: { ...traceHeaders(), "content-type": "application/json", [SERVICE_KEY_HEADER]: this._serviceKey },
        signal: AbortSignal.timeout(TIMEOUT_MS),
      });
    } catch (e) {
      throw this.unavailable((e as Error).name);
    }
    if (res.status === StatusCode.NOT_FOUND) return null;
    if (!res.ok) throw this.unavailable(`status ${res.status}`);
    const account = ((await res.json()) as { data?: { account?: IAccountDTO } }).data?.account;
    if (!account || typeof account.id !== "string") throw this.unavailable("unexpected answer");
    return account;
  }

  private unavailable(reason: string): AppError {
    Logger.warn("The user service did not answer", { reason });
    return new AppError(AUTH_MESSAGES.UPSTREAM_UNAVAILABLE, StatusCode.SERVICE_UNAVAILABLE, ERROR_CODES.UPSTREAM_UNAVAILABLE);
  }
}
