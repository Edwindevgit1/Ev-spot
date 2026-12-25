import { HttpStatus, Injectable, Logger } from "@nestjs/common";
import { ConfigService } from "@nestjs/config";
import mongoose from "mongoose";
import type { AllConfigType } from "../../config/config.type";
import { ERROR_CODES } from "../../constants/error-codes";
import { AUTH_MESSAGES } from "../../constants/messages";
import { SERVICE_KEY_HEADER, SUBSCRIPTION_ROUTES } from "../../constants/routes";
import { AppError } from "../../utils/app-error";
import { traceHeaders } from "../../utils/trace-context";
import { type LiveOwner, SubscriptionClient } from "./subscription.client";

const { EJSON } = mongoose.mongo.BSON;
/** Short: the map waits for it. */
const TIMEOUT_MS = 4_000;

/** Calls the subscription service: POST /internal/subscription/<operation>, arguments as Extended JSON. */
@Injectable()
export class HttpSubscriptionClient extends SubscriptionClient {
  private readonly logger = new Logger(HttpSubscriptionClient.name);
  private readonly baseUrl: string;
  private readonly serviceKey: string;

  constructor(configService: ConfigService<AllConfigType>) {
    super();
    this.baseUrl = configService.getOrThrow("clients.subscriptionServiceUrl", { infer: true });
    this.serviceKey = configService.getOrThrow("clients.internalServiceKey", { infer: true });
  }

  async ownerHasLiveSubscription(ownerId: string): Promise<boolean> {
    return (await this.call("subscriptions.ownerHasLiveSubscription", ownerId)) === true;
  }

  async liveOwners(): Promise<LiveOwner[]> {
    const rows = (await this.call("subscriptions.liveOwners")) as { ownerId: unknown; expiresAt: Date | null }[];
    return rows.map((r) => ({ ownerId: String(r.ownerId), expiresAt: r.expiresAt }));
  }

  private async call(operation: string, ...args: unknown[]): Promise<unknown> {
    try {
      const res = await fetch(this.baseUrl + SUBSCRIPTION_ROUTES.operation(operation), {
        method: "POST",
        headers: { ...traceHeaders(), "content-type": "application/json", [SERVICE_KEY_HEADER]: this.serviceKey },
        body: EJSON.stringify({ count: args.length, args: Object.fromEntries(args.map((a, i) => [String(i), a])) }, { relaxed: true, ignoreUndefined: true }),
        signal: AbortSignal.timeout(TIMEOUT_MS),
      });
      if (!res.ok) throw new Error(`status ${res.status}`);
      const answer = EJSON.parse(await res.text(), { relaxed: true }) as { ok?: boolean; result?: unknown };
      if (!answer.ok) throw new Error("refused");
      return answer.result;
    } catch (e) {
      this.logger.warn("The subscription service did not answer", { operation, reason: (e as Error).name });
      throw new AppError(AUTH_MESSAGES.UPSTREAM_UNAVAILABLE, HttpStatus.SERVICE_UNAVAILABLE, ERROR_CODES.UPSTREAM_UNAVAILABLE);
    }
  }
}
