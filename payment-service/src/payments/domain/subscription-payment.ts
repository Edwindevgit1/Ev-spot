import type { Types } from "mongoose";
import type { PaymentMode } from "./payment-mode";

/** Who takes the money of a plan payment: the signed gateway, or the owner's wallet. */
export const PAYMENT_PROVIDER = "evspot-signed";
export const WALLET_PROVIDER = "wallet";
export const GATEWAY_CURRENCY = "INR";

export const PAYMENT_KINDS = ["initial", "renewal"] as const;
export type PaymentKind = (typeof PAYMENT_KINDS)[number];

export const SUBSCRIPTION_PAYMENT_STATUSES = ["created", "paid", "failed"] as const;
export type SubscriptionPaymentStatus = (typeof SUBSCRIPTION_PAYMENT_STATUSES)[number];

/** One attempt to pay a monthly fee. */
export interface SubscriptionPayment {
  _id: Types.ObjectId;
  ownerId: Types.ObjectId;
  subscriptionId: Types.ObjectId;
  kind: PaymentKind;
  amountPaise: number;
  status: SubscriptionPaymentStatus;
  provider: string;
  providerOrderId: string;
  providerPaymentId?: string;
  /** Set by the server. Absent on older records. */
  mode?: PaymentMode;
  /** Gateway orders: the currency of amountPaise. */
  currency?: string;
  /** Gateway orders: the month the order was opened for, "initial" or "renew-<expiry>". Absent on older orders. */
  period?: string;
  /** When the gateway's capture (providerPaymentId) was saved. From then on the money is either applied or returned. */
  capturedAt?: Date;
  /** When the sweep last tried to finish this payment. It only orders the sweep's queue. */
  recoveryTriedAt?: Date;
  /** When the captured money was returned to the wallet instead of applied. */
  returnedAt?: Date;
  /** Further captures on the same record: none of them can buy anything. */
  extraCaptures?: { providerPaymentId: string; capturedAt: Date; returnedAt?: Date }[];
  failureReason?: string;
  paidAt?: Date;
  /** The month this payment buys. Set when it is verified. */
  periodStart?: Date;
  periodEnd?: Date;
  createdAt: Date;
  updatedAt: Date;
}
