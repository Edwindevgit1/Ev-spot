/*
 * The payment service, as this service calls it. Each call is one operation: POST /internal/payment/<operation> with its
 * arguments as Extended JSON.
 *  - the operation refused: an AppError, as final as if it had happened here;
 *  - the operation broke there: an Error carrying the payment service's description of it;
 *  - no answer, or a broken one: PaymentUnavailableError. The operation may or may not have happened.
 */
import { EJSON } from "bson";
import { AppError } from "../../errors/AppError";
import { PAYMENT_ROUTES, SERVICE_KEY_HEADER } from "../../constants/routes";
import type { IPlanPayments } from "../../interfaces/service/clients/IPlanPayments";
import { traceHeaders } from "../../utils/traceContext";

const TIMEOUT_MS = 10_000;

export class PaymentUnavailableError extends Error {
  constructor(reason: string) {
    super(`The payment service did not answer: ${reason}`);
    this.name = "PaymentUnavailableError";
  }
}

interface Answer {
  ok: boolean;
  result?: unknown;
  error?: { status: number; code?: string; message: string };
  fault?: { name: string; codeName?: string; code?: number; message: string };
}

export class PaymentClient implements IPlanPayments {
  constructor(
    private _baseUrl: string,
    private _serviceKey: string,
  ) {}

  private async call<T>(operation: string, ...args: unknown[]): Promise<T> {
    let answer: Answer;
    try {
      const res = await fetch(this._baseUrl + PAYMENT_ROUTES.operation(operation), {
        method: "POST",
        headers: { ...traceHeaders(), "content-type": "application/json", [SERVICE_KEY_HEADER]: this._serviceKey },
        body: EJSON.stringify({ count: args.length, args: Object.fromEntries(args.map((a, i) => [String(i), a])) }, { relaxed: true, ignoreUndefined: true }),
        signal: AbortSignal.timeout(TIMEOUT_MS),
      });
      if (!res.ok) throw new Error(`status ${res.status}`);
      answer = EJSON.parse(await res.text(), { relaxed: true }) as Answer;
    } catch (e) {
      throw new PaymentUnavailableError((e as Error).message.startsWith("status ") ? (e as Error).message : (e as Error).name);
    }
    if (!answer.ok) {
      if (answer.fault) {
        const { message, ...rest } = answer.fault;
        throw Object.assign(new Error(message), rest);
      }
      if (!answer.error) throw new PaymentUnavailableError("unexpected answer");
      throw new AppError(answer.error.message, answer.error.status, answer.error.code);
    }
    return answer.result as T;
  }

  view(...a: Parameters<IPlanPayments["view"]>): ReturnType<IPlanPayments["view"]> {
    return this.call("payments.view", ...a);
  }
  list(...a: Parameters<IPlanPayments["list"]>): ReturnType<IPlanPayments["list"]> {
    return this.call("payments.list", ...a);
  }
  async abandon(...a: Parameters<IPlanPayments["abandon"]>): Promise<void> {
    await this.call("payments.abandon", ...a);
  }
  totals(): ReturnType<IPlanPayments["totals"]> {
    return this.call("figures.totals");
  }
  legacyPlanCount(): Promise<number> {
    return this.call("plans.legacyCount");
  }
}
