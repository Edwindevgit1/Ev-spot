import type { Types } from "mongoose";
import type { PaymentMode } from "../../payments/domain/payment-mode";

/** The history line of money added through Razorpay: one per top-up. */
export const topUpKey = (topUpId: string): string => `topup:${topUpId}`;

/**
 * created: an order that nobody is known to have paid. captured: its money was taken and is owed to the wallet. credited: it
 * is in the wallet. abandoned: not paid for days, so Razorpay is no longer asked; a payment it reports later still counts.
 */
export const TOP_UP_STATUSES = ["created", "captured", "credited", "abandoned"] as const;
export type TopUpStatus = (typeof TOP_UP_STATUSES)[number];

/** One Razorpay order for adding money to a wallet. */
export interface WalletTopUp {
  _id: Types.ObjectId;
  userId: Types.ObjectId;
  amountPaise: number;
  currency: string;
  status: TopUpStatus;
  orderId: string;
  providerPaymentId?: string;
  /** "simulated" for Razorpay's test mode, whose money is not real. */
  mode: PaymentMode;
  capturedAt?: Date;
  creditedAt?: Date;
  /** When the sweep next looks at it. Absent: never. */
  checkAt?: Date;
  /** How often Razorpay was asked and had no payment. */
  checks: number;
  createdAt: Date;
  updatedAt: Date;
}
