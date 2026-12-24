import { type Document, Schema, type Types } from "mongoose";
import { PAYMENT_MODES, type PaymentMode } from "../constants/payment.constants";
import { defineModel } from "../utils/defineModel";

/**
 * created: an order that nobody is known to have paid. captured: its money was taken and is owed to the wallet. credited: it
 * is in the wallet. abandoned: not paid for days, so Razorpay is no longer asked; a payment it reports later still counts.
 */
export const TOP_UP_STATUSES = ["created", "captured", "credited", "abandoned"] as const;
export type TopUpStatus = (typeof TOP_UP_STATUSES)[number];

/** Collection `wallet_top_ups`. One row per Razorpay order for adding money to a wallet. */
export interface IWalletTopUp extends Document {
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

const topUpSchema = new Schema<IWalletTopUp>(
  {
    userId: { type: Schema.Types.ObjectId, required: true, index: true },
    amountPaise: { type: Number, required: true, min: 1 },
    currency: { type: String, required: true },
    status: { type: String, enum: TOP_UP_STATUSES, required: true, default: "created" },
    orderId: { type: String, required: true, unique: true },
    // One Razorpay payment can never fill two orders.
    providerPaymentId: { type: String, unique: true, sparse: true },
    mode: { type: String, enum: PAYMENT_MODES, required: true },
    capturedAt: Date,
    creditedAt: Date,
    checkAt: Date,
    checks: { type: Number, required: true, default: 0 },
  },
  { timestamps: true, collection: "wallet_top_ups" },
);
topUpSchema.index({ checkAt: 1 }, { sparse: true });
export const WalletTopUp = defineModel<IWalletTopUp>("WalletTopUp", topUpSchema);
