import { createHmac, randomBytes, timingSafeEqual } from "node:crypto";
import { PAYMENT_PROVIDER } from "../constants/subscription.constants.js";

/** What the subscription service needs from a payment gateway. Swap the implementation to move to a hosted provider. */
export interface IPaymentGateway {
  readonly provider: string;
  /** False when no signing secret is set. Payments are refused rather than accepted unverified. */
  readonly configured: boolean;
  createOrder(amountPaise: number, receipt: string): Promise<{ orderId: string }>;
  /** The signature a genuine payment carries. Used by test mode to produce a real, verifiable signature. */
  sign(orderId: string, paymentId: string): string;
  verifyPayment(orderId: string, paymentId: string, signature: string): boolean;
  verifyWebhook(rawBody: Buffer | string, signature: string): boolean;
}

const safeEqual = (a: string, b: string): boolean => {
  const x = Buffer.from(a);
  const y = Buffer.from(b);
  return x.length === y.length && timingSafeEqual(x, y);
};

/**
 * Gateway with Razorpay-compatible signatures: HMAC-SHA256 of "orderId|paymentId" for a checkout result, and of the raw
 * body for a webhook, both keyed with the shared secret. Orders are issued here. To use a hosted gateway, create the
 * order through its API in `createOrder` and keep the verification below.
 */
export class SignedPaymentGateway implements IPaymentGateway {
  readonly provider = PAYMENT_PROVIDER;

  constructor(private _secret?: string) {}

  get configured(): boolean {
    return !!this._secret;
  }

  async createOrder(_amountPaise: number, _receipt: string): Promise<{ orderId: string }> {
    return { orderId: `order_${randomBytes(10).toString("hex")}` };
  }

  private hmac(data: string | Buffer): string {
    return createHmac("sha256", this._secret ?? "")
      .update(data)
      .digest("hex");
  }

  sign(orderId: string, paymentId: string): string {
    return this.hmac(`${orderId}|${paymentId}`);
  }

  verifyPayment(orderId: string, paymentId: string, signature: string): boolean {
    return this.configured && safeEqual(this.sign(orderId, paymentId), signature);
  }

  verifyWebhook(rawBody: Buffer | string, signature: string): boolean {
    return this.configured && safeEqual(this.hmac(rawBody), signature);
  }
}
