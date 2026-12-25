import type { Types } from "mongoose";
import type { PaymentMode } from "./payment-mode";
import type { PlanModel } from "./plan-model";
import type { PaymentKind } from "./subscription-payment";

/**
 * The platform's revenue: one line per paid subscription payment, whether paid from the owner's wallet or through a gateway.
 * `paymentId` is unique, so a payment is counted once. The revenue wallet's balance is the sum of these lines.
 */
export interface RevenueEntry {
  _id: Types.ObjectId;
  paymentId: Types.ObjectId;
  ownerId: Types.ObjectId;
  subscriptionId: Types.ObjectId;
  kind: PaymentKind;
  planType: PlanModel;
  amountPaise: number;
  /** Copied from the payment. Absent on older lines. */
  mode?: PaymentMode;
  /** Set on a line added later by revenue recovery. */
  recoveredAt?: Date;
  createdAt: Date;
  updatedAt: Date;
}
