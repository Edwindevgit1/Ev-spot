/*
 * The payment service, as this service calls it. Each call is one operation: POST /internal/payment/<operation> with its
 * arguments as Extended JSON.
 *  - the operation refused: an AppError, as final as if it had happened here;
 *  - the operation broke there: an Error carrying the payment service's description of it;
 *  - no answer, or a broken one: PaymentUnavailableError. The operation may or may not have happened.
 */
import { Injectable } from "@nestjs/common";
import { ConfigService } from "@nestjs/config";
import { EJSON } from "bson";
import type { AllConfigType } from "../../config/config.type";
import { PAYMENT_ROUTES, SERVICE_KEY_HEADER } from "../../constants/routes";
import { AppError } from "../../utils/app-error";
import { traceHeaders } from "../../utils/trace-context";
import { type MoneyTotals, PaymentClient, type PaymentView, type PlanPayment } from "./payment.client";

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

@Injectable()
export class HttpPaymentClient extends PaymentClient {
  private readonly baseUrl: string;
  private readonly serviceKey: string;

  constructor(configService: ConfigService<AllConfigType>) {
    super();
    this.baseUrl = configService.getOrThrow("clients.paymentServiceUrl", { infer: true });
    this.serviceKey = configService.getOrThrow("clients.internalServiceKey", { infer: true });
  }

  view(subscriptionId: string | null): Promise<PaymentView> {
    return this.call("payments.view", subscriptionId);
  }

  list(ownerId: string): Promise<PlanPayment[]> {
    return this.call("payments.list", ownerId);
  }

  async abandon(subscriptionId: string, reason: string): Promise<void> {
    await this.call("payments.abandon", subscriptionId, reason);
  }

  totals(): Promise<MoneyTotals> {
    return this.call("figures.totals");
  }

  legacyPlanCount(): Promise<number> {
    return this.call("plans.legacyCount");
  }

  private async call<T>(operation: string, ...args: unknown[]): Promise<T> {
    let answer: Answer;
    try {
      const res = await fetch(this.baseUrl + PAYMENT_ROUTES.operation(operation), {
        method: "POST",
        headers: { ...traceHeaders(), "content-type": "application/json", [SERVICE_KEY_HEADER]: this.serviceKey },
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
}
