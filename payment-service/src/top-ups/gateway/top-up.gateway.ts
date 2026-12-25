import type { PaymentMode } from "../../payments/domain/payment-mode";

/** A payment as Razorpay describes it, as far as it matters here. Amounts are in paise. */
export interface GatewayPayment {
  id: string;
  orderId: string;
  amountPaise: number;
  currency: string;
  /** created, authorized, captured, refunded or failed. The money is ours only once it is captured. */
  status: string;
}

/** Where the money for a wallet is taken. */
export abstract class TopUpGateway {
  abstract readonly keyId: string;

  /** Test keys never move real money. */
  abstract readonly mode: PaymentMode;

  abstract createOrder(amountPaise: number, currency: string, receipt: string): Promise<string>;

  abstract payment(paymentId: string): Promise<GatewayPayment | null>;

  abstract paymentsOf(orderId: string): Promise<GatewayPayment[]>;

  /** Takes an authorized payment. Null when Razorpay refuses, for one because it was taken in the meantime. */
  abstract capture(payment: GatewayPayment): Promise<GatewayPayment | null>;

  abstract verifyCheckout(orderId: string, paymentId: string, signature: string): boolean;

  abstract verifyWebhook(rawBody: Buffer, signature: string): boolean;
}

/** Razorpay did not answer, or not in a way that says anything about the payment. Asking again later is safe. */
export class GatewayUnavailableError extends Error {
  constructor(reason: string) {
    super(`Razorpay did not answer: ${reason}`);
    this.name = "GatewayUnavailableError";
  }
}
