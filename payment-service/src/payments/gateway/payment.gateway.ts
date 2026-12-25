/** What paying for a plan needs from a payment gateway. Provide another adapter to move to a hosted provider. */
export abstract class PaymentGateway {
  abstract readonly provider: string;

  /** False when no signing secret is set. Payments are refused rather than accepted unverified. */
  abstract readonly configured: boolean;

  abstract createOrder(amountPaise: number, receipt: string): Promise<{ orderId: string }>;

  /** The signature a genuine payment carries. Used by test mode to produce a real, verifiable signature. */
  abstract sign(orderId: string, paymentId: string): string;

  abstract verifyPayment(orderId: string, paymentId: string, signature: string): boolean;

  abstract verifyWebhook(rawBody: Buffer | string, signature: string): boolean;
}
