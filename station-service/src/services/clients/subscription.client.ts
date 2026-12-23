/* The subscription service, as this one calls it: POST /internal/subscription/<operation>, arguments as Extended JSON. */
import mongoose from "mongoose";
import { ERROR_CODES } from "@/constants/errorCodes";
import { AUTH_MESSAGES } from "@/constants/messages";
import { SERVICE_KEY_HEADER, SUBSCRIPTION_ROUTES } from "@/constants/routes";
import { StatusCode } from "@/constants/statusCode";
import { AppError } from "@/errors/AppError";
import { Logger } from "@/utils/logger";
import { traceHeaders } from "@/utils/traceContext";

const { EJSON } = mongoose.mongo.BSON;
/** Short: the map waits for it. */
const TIMEOUT_MS = 4_000;

export interface ILiveOwner {
  ownerId: string;
  /** When the plan ends by itself. Null: it runs until it is cancelled. */
  expiresAt: Date | null;
}

export class SubscriptionClient {
  constructor(
    private _baseUrl: string,
    private _serviceKey: string,
  ) {}

  async ownerHasLiveSubscription(ownerId: string): Promise<boolean> {
    return (await this.call("subscriptions.ownerHasLiveSubscription", ownerId)) === true;
  }

  async liveOwners(): Promise<ILiveOwner[]> {
    const rows = (await this.call("subscriptions.liveOwners")) as { ownerId: unknown; expiresAt: Date | null }[];
    return rows.map((r) => ({ ownerId: String(r.ownerId), expiresAt: r.expiresAt }));
  }

  private async call(operation: string, ...args: unknown[]): Promise<unknown> {
    try {
      const res = await fetch(this._baseUrl + SUBSCRIPTION_ROUTES.operation(operation), {
        method: "POST",
        headers: { ...traceHeaders(), "content-type": "application/json", [SERVICE_KEY_HEADER]: this._serviceKey },
        body: EJSON.stringify({ count: args.length, args: Object.fromEntries(args.map((a, i) => [String(i), a])) }, { relaxed: true, ignoreUndefined: true }),
        signal: AbortSignal.timeout(TIMEOUT_MS),
      });
      if (!res.ok) throw new Error(`status ${res.status}`);
      const answer = EJSON.parse(await res.text(), { relaxed: true }) as { ok?: boolean; result?: unknown };
      if (!answer.ok) throw new Error("refused");
      return answer.result;
    } catch (e) {
      Logger.warn("The subscription service did not answer", { operation, reason: (e as Error).name });
      throw new AppError(AUTH_MESSAGES.UPSTREAM_UNAVAILABLE, StatusCode.SERVICE_UNAVAILABLE, ERROR_CODES.UPSTREAM_UNAVAILABLE);
    }
  }
}
