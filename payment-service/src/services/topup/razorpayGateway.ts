/*
 * Razorpay over its REST API: an order is opened here, the browser pays it in Razorpay's own window, and what became of it is
 * asked here. https://razorpay.com/docs/api
 */
import { createHmac, timingSafeEqual } from "node:crypto";
import type { PaymentMode } from "../../constants/payment.constants";

const TIMEOUT_MS = 10_000;

/** A payment as Razorpay describes it, as far as it matters here. Amounts are in paise. */
export interface IGatewayPayment {
  id: string;
  orderId: string;
  amountPaise: number;
  currency: string;
  /** created, authorized, captured, refunded or failed. The money is ours only once it is captured. */
  status: string;
}

export interface ITopUpGateway {
  readonly keyId: string;
  /** Test keys never move real money. */
  readonly mode: PaymentMode;
  createOrder(amountPaise: number, currency: string, receipt: string): Promise<string>;
  payment(paymentId: string): Promise<IGatewayPayment | null>;
  paymentsOf(orderId: string): Promise<IGatewayPayment[]>;
  /** Takes an authorized payment. Null when Razorpay refuses, for one because it was taken in the meantime. */
  capture(payment: IGatewayPayment): Promise<IGatewayPayment | null>;
  verifyCheckout(orderId: string, paymentId: string, signature: string): boolean;
  verifyWebhook(rawBody: Buffer, signature: string): boolean;
}

/** Razorpay did not answer, or not in a way that says anything about the payment. Asking again later is safe. */
export class GatewayUnavailableError extends Error {
  constructor(reason: string) {
    super(`Razorpay did not answer: ${reason}`);
    this.name = "GatewayUnavailableError";
  }
}

const matches = (expected: string, given: string): boolean => {
  const a = Buffer.from(expected);
  const b = Buffer.from(given);
  return a.length === b.length && timingSafeEqual(a, b);
};

/** Null when it is not a payment, so nothing is ever decided on a field that is missing. */
export function gatewayPayment(value: unknown): IGatewayPayment | null {
  const v = (value ?? {}) as Record<string, unknown>;
  if (typeof v.id !== "string" || typeof v.order_id !== "string" || typeof v.amount !== "number" || typeof v.currency !== "string" || typeof v.status !== "string") return null;
  return { id: v.id, orderId: v.order_id, amountPaise: v.amount, currency: v.currency, status: v.status };
}

export class RazorpayGateway implements ITopUpGateway {
  constructor(
    readonly keyId: string,
    private _keySecret: string,
    /** Unset, no webhook is accepted: what they would have said is then asked for. */
    private _webhookSecret: string | undefined,
    private _apiUrl: string,
  ) {}

  get mode(): PaymentMode {
    return this.keyId.startsWith("rzp_live_") ? "live" : "simulated";
  }

  async createOrder(amountPaise: number, currency: string, receipt: string): Promise<string> {
    const order = (await this.call("/v1/orders", { amount: amountPaise, currency, receipt })) as { id?: unknown; amount?: unknown } | null;
    if (typeof order?.id !== "string" || order.amount !== amountPaise) throw new GatewayUnavailableError("unexpected order");
    return order.id;
  }

  async payment(paymentId: string): Promise<IGatewayPayment | null> {
    return gatewayPayment(await this.call(`/v1/payments/${encodeURIComponent(paymentId)}`));
  }

  async paymentsOf(orderId: string): Promise<IGatewayPayment[]> {
    const answer = (await this.call(`/v1/orders/${encodeURIComponent(orderId)}/payments`)) as { items?: unknown } | null;
    return (Array.isArray(answer?.items) ? answer.items : []).flatMap((item) => gatewayPayment(item) ?? []);
  }

  async capture(payment: IGatewayPayment): Promise<IGatewayPayment | null> {
    return gatewayPayment(await this.call(`/v1/payments/${encodeURIComponent(payment.id)}/capture`, { amount: payment.amountPaise, currency: payment.currency }));
  }

  verifyCheckout(orderId: string, paymentId: string, signature: string): boolean {
    return matches(this.hmac(this._keySecret, `${orderId}|${paymentId}`), signature);
  }

  verifyWebhook(rawBody: Buffer, signature: string): boolean {
    return !!this._webhookSecret && matches(this.hmac(this._webhookSecret, rawBody), signature);
  }

  private hmac(secret: string, data: string | Buffer): string {
    return createHmac("sha256", secret).update(data).digest("hex");
  }

  /** Null when Razorpay refuses the request itself, which it says with an error of its own. Errors here name a status, never a key. */
  private async call(path: string, body?: unknown): Promise<unknown> {
    let res: Response;
    let answer: unknown;
    try {
      res = await fetch(this._apiUrl + path, {
        method: body ? "POST" : "GET",
        headers: { authorization: `Basic ${Buffer.from(`${this.keyId}:${this._keySecret}`).toString("base64")}`, ...(body ? { "content-type": "application/json" } : {}) },
        ...(body ? { body: JSON.stringify(body) } : {}),
        redirect: "error",
        signal: AbortSignal.timeout(TIMEOUT_MS),
      });
      answer = await res.json().catch(() => undefined);
    } catch (e) {
      throw new GatewayUnavailableError((e as Error).name);
    }
    if (res.ok && answer) return answer;
    if ((res.status === 400 || res.status === 404) && (answer as { error?: unknown } | undefined)?.error) return null;
    throw new GatewayUnavailableError(res.status === 401 ? "it does not accept RAZORPAY_KEY_ID and RAZORPAY_KEY_SECRET" : `status ${res.status}`);
  }
}
