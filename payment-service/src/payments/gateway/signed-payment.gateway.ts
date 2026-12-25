import { createHmac, randomBytes, timingSafeEqual } from "node:crypto";
import { PAYMENT_PROVIDER } from "../domain/subscription-payment";
import { PaymentGateway } from "./payment.gateway";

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
export class SignedPaymentGateway extends PaymentGateway {
  readonly provider = PAYMENT_PROVIDER;

  constructor(private readonly secret?: string) {
    super();
  }

  get configured(): boolean {
    return !!this.secret;
  }

  async createOrder(_amountPaise: number, _receipt: string): Promise<{ orderId: string }> {
    return { orderId: `order_${randomBytes(10).toString("hex")}` };
  }

  private hmac(data: string | Buffer): string {
    return createHmac("sha256", this.secret ?? "")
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
