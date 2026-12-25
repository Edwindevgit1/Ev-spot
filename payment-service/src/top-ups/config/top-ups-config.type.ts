export type TopUpsConfig = {
  /** The keys for adding money to a wallet. Without them nobody can (except test money, see PAYMENTS_SIMULATED). */
  razorpay?: {
    keyId: string;
    keySecret: string;
    /** Verifies Razorpay's reports to /webhooks/topups. Unset, they are refused, and Razorpay is asked every few minutes instead. */
    webhookSecret?: string;
  };
  razorpayApiUrl: string;
};
