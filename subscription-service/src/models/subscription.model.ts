import type { ObjectId } from "bson";
import type { PlanModel, RenewalStatus, SubscriptionStatus } from "../constants/subscription.constants";

/** Collection `subscription_plans`. Exactly one document per plan type, holding what the admin currently charges. */
export interface ISubscriptionPlan {
  _id: ObjectId;
  planType: PlanModel;
  enabled: boolean;
  /** Fixed plan only: the monthly price in paise. */
  monthlyAmountPaise?: number;
  /** Commission plan only: the platform's share of each paid charging transaction, in percent (up to 2 decimals). */
  commissionPercent?: number;
  /** Goes up on every price change. A pending selection made at an older version is not allowed to proceed. */
  version: number;
  updatedBy?: ObjectId;
  createdAt: Date;
  updatedAt: Date;
}

/** The price the owner agreed to. Later admin changes never touch it. */
export interface IPricingSnapshot {
  planVersion: number;
  monthlyAmountPaise?: number;
  commissionPercent?: number;
}

export interface IAppliedPayment {
  paymentId: ObjectId;
  periodStart: Date;
  periodEnd: Date;
  /** When it was applied. */
  at?: Date;
}

/** Collection `owner_subscriptions`. Every subscription an owner ever had is kept; at most one is active. */
export interface IOwnerSubscription {
  _id: ObjectId;
  ownerId: ObjectId;
  planType: PlanModel;
  status: SubscriptionStatus;
  pricing: IPricingSnapshot;
  paymentStatus: "not_required" | "unpaid" | "paid";
  renewalStatus: RenewalStatus;
  /** Fixed plan: the paid period. Commission plans have no end date. */
  startDate?: Date;
  expiryDate?: Date;
  /** Commission plan: when and which version of the terms the owner accepted. */
  agreementAcceptedAt?: Date;
  agreementVersion?: string;
  /** Fixed plan: when the owner cancelled. It runs until the paid month ends and does not renew. */
  cancelledAt?: Date;
  /** The payments (kept by the payment service) that activated or extended this plan, and those it refused: their money is returned there. */
  appliedPayments?: IAppliedPayment[];
  refusedPayments?: ObjectId[];
  endedAt?: Date;
  endedReason?: string;
  /** The payment this plan was ended to make way for. It comes back if that payment is refused. */
  endedForPayment?: ObjectId;
  createdAt: Date;
  updatedAt: Date;
}
