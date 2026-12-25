import { HttpStatus, Injectable, Logger } from "@nestjs/common";
import { ConfigService } from "@nestjs/config";
import type { AllConfigType } from "../../config/config.type";
import { ERROR_CODES } from "../../constants/error-codes";
import { AUTH_MESSAGES } from "../../constants/messages";
import { SERVICE_KEY_HEADER, USER_ROUTES } from "../../constants/routes";
import { AppError } from "../../utils/app-error";
import { traceHeaders } from "../../utils/trace-context";
import { type Account, type Car, UserClient } from "./user.client";

const TIMEOUT_MS = 3_000;
/** The user service takes at most this many ids in one call. */
const BATCH = 100;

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

  async account(userId: string): Promise<Account | null> {
    const res = await this.call(USER_ROUTES.account(userId));
    if (res.status === HttpStatus.NOT_FOUND) return null;
    const account = (await this.data<{ account?: Account }>(res)).account;
    if (!account) throw this.unavailable("unexpected answer");
    return account;
  }

  async accounts(userIds: string[]): Promise<Account[]> {
    const ids = [...new Set(userIds)];
    const found: Account[] = [];
    for (let i = 0; i < ids.length; i += BATCH) {
      const data = await this.data<{ accounts?: Account[] }>(await this.call(USER_ROUTES.accounts(ids.slice(i, i + BATCH))));
      if (!data.accounts) throw this.unavailable("unexpected answer");
      found.push(...data.accounts);
    }
    return found;
  }

  async owners(): Promise<Account[]> {
    const data = await this.data<{ accounts?: Account[] }>(await this.call(USER_ROUTES.OWNERS));
    if (!data.accounts) throw this.unavailable("unexpected answer");
    return data.accounts;
  }

  async car(userId: string, carId: string): Promise<Car | null> {
    const res = await this.call(USER_ROUTES.car(userId, carId));
    if (res.status === HttpStatus.NOT_FOUND) return null;
    const car = (await this.data<{ car?: Car }>(res)).car;
    if (!car) throw this.unavailable("unexpected answer");
    return car;
  }

  private async call(path: string): Promise<Response> {
    try {
      return await fetch(this.baseUrl + path, { headers: { ...traceHeaders(), [SERVICE_KEY_HEADER]: this.serviceKey }, signal: AbortSignal.timeout(TIMEOUT_MS) });
    } catch (e) {
      throw this.unavailable((e as Error).name);
    }
  }

  private async data<T>(res: Response): Promise<T> {
    if (!res.ok) throw this.unavailable(`status ${res.status}`);
    return ((await res.json()) as { data?: T }).data ?? ({} as T);
  }

  private unavailable(reason: string): AppError {
    this.logger.warn("The user service did not answer", { reason });
    return new AppError(AUTH_MESSAGES.UPSTREAM_UNAVAILABLE, HttpStatus.SERVICE_UNAVAILABLE, ERROR_CODES.UPSTREAM_UNAVAILABLE);
  }
}
