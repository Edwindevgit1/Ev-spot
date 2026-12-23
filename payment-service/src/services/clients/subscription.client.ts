/*
 * The subscription service, as this service calls it. Each call is one operation: POST /internal/subscription/<operation>
 * with its arguments as Extended JSON, so ids and times arrive as ids and times.
 *
 * Three kinds of failure:
 *  - the operation refused (not an eligible owner, a price that changed): an AppError, as final as if it had happened here;
 *  - the operation broke there: an Error carrying the subscription service's description of it;
 *  - no answer, or a broken one: SubscriptionUnavailableError. The operation may or may not have happened; asking again about
 *    a payment gets the same answer, so it is safe.
 */
import mongoose from "mongoose";
import { AppError } from "../../errors/AppError";
import { SERVICE_KEY_HEADER, SUBSCRIPTION_ROUTES } from "../../constants/routes";
import type { ISubscriptionPlans } from "../../interfaces/service/clients/ISubscriptionPlans";
import { traceHeaders } from "../../utils/traceContext";

const { EJSON } = mongoose.mongo.BSON;
const TIMEOUT_MS = 10_000;

export class SubscriptionUnavailableError extends Error {
  constructor(reason: string) {
    super(`The subscription service did not answer: ${reason}`);
    this.name = "SubscriptionUnavailableError";
  }
}

interface Answer {
  ok: boolean;
  result?: unknown;
  error?: { status: number; code?: string; message: string };
  fault?: { name: string; codeName?: string; code?: number; message: string };
}

export class SubscriptionClient implements ISubscriptionPlans {
  constructor(
    private _baseUrl: string,
    private _serviceKey: string,
  ) {}

  private async call<T>(operation: string, ...args: unknown[]): Promise<T> {
    let answer: Answer;
    try {
      const res = await fetch(this._baseUrl + SUBSCRIPTION_ROUTES.operation(`subscriptions.${operation}`), {
        method: "POST",
        headers: { ...traceHeaders(), "content-type": "application/json", [SERVICE_KEY_HEADER]: this._serviceKey },
        body: EJSON.stringify({ count: args.length, args: Object.fromEntries(args.map((a, i) => [String(i), a])) }, { relaxed: true, ignoreUndefined: true }),
        signal: AbortSignal.timeout(TIMEOUT_MS),
      });
      if (!res.ok) throw new Error(`status ${res.status}`);
      answer = EJSON.parse(await res.text(), { relaxed: true }) as Answer;
    } catch (e) {
      throw new SubscriptionUnavailableError((e as Error).message.startsWith("status ") ? (e as Error).message : (e as Error).name);
    }
    if (!answer.ok) {
      if (answer.fault) {
        const { message, ...rest } = answer.fault;
        throw Object.assign(new Error(message), rest);
      }
      if (!answer.error) throw new SubscriptionUnavailableError("unexpected answer");
      throw new AppError(answer.error.message, answer.error.status, answer.error.code);
    }
    return answer.result as T;
  }

  async prepareToPay(ownerId: string): Promise<void> {
    await this.call("prepareToPay", ownerId);
  }
  pendingForPayment(...a: Parameters<ISubscriptionPlans["pendingForPayment"]>): ReturnType<ISubscriptionPlans["pendingForPayment"]> {
    return this.call("pendingForPayment", ...a);
  }
  renewable(...a: Parameters<ISubscriptionPlans["renewable"]>): ReturnType<ISubscriptionPlans["renewable"]> {
    return this.call("renewable", ...a);
  }
  stillDue(...a: Parameters<ISubscriptionPlans["stillDue"]>): ReturnType<ISubscriptionPlans["stillDue"]> {
    return this.call("stillDue", ...a);
  }
  applyPayment(...a: Parameters<ISubscriptionPlans["applyPayment"]>): ReturnType<ISubscriptionPlans["applyPayment"]> {
    return this.call("applyPayment", ...a);
  }
  describe(...a: Parameters<ISubscriptionPlans["describe"]>): ReturnType<ISubscriptionPlans["describe"]> {
    return this.call("describe", ...a);
  }
  records(...a: Parameters<ISubscriptionPlans["records"]>): ReturnType<ISubscriptionPlans["records"]> {
    return this.call("records", ...a);
  }
  commissionTerms(...a: Parameters<ISubscriptionPlans["commissionTerms"]>): ReturnType<ISubscriptionPlans["commissionTerms"]> {
    return this.call("commissionTerms", ...a);
  }
}
