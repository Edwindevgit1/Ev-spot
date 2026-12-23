import { type Document, Schema, type Types } from "mongoose";
import { PLAN_MODELS, RENEWAL_STATUSES, SUBSCRIPTION_STATUSES, type PlanModel, type RenewalStatus, type SubscriptionStatus } from "../constants/subscription.constants";
import { defineModel } from "../utils/defineModel";

/** Collection `subscription_plans`. Exactly one document per plan type, holding what the admin currently charges. */
export interface ISubscriptionPlan extends Document {
  planType: PlanModel;
  enabled: boolean;
  /** Fixed plan only: the monthly price in paise. */
  monthlyAmountPaise?: number;
  /** Commission plan only: the platform's share of each paid charging transaction, in percent (up to 2 decimals). */
  commissionPercent?: number;
  /** Goes up on every price change. A pending selection made at an older version is not allowed to proceed. */
  version: number;
  updatedBy?: Types.ObjectId;
  createdAt: Date;
  updatedAt: Date;
}

const planSchema = new Schema<ISubscriptionPlan>(
  {
    planType: { type: String, enum: PLAN_MODELS, required: true, unique: true },
    enabled: { type: Boolean, required: true, default: false },
    monthlyAmountPaise: { type: Number, min: 1 },
    commissionPercent: { type: Number, gt: 0, max: 100 },
    version: { type: Number, required: true, default: 1 },
    updatedBy: { type: Schema.Types.ObjectId },
  },
  { timestamps: true, collection: "subscription_plans" },
);
export const SubscriptionPlan = defineModel<ISubscriptionPlan>("SubscriptionPlan", planSchema);

/** The price the owner agreed to. Later admin changes never touch it. */
export interface IPricingSnapshot {
  planVersion: number;
  monthlyAmountPaise?: number;
  commissionPercent?: number;
}

export interface IAppliedPayment {
  paymentId: Types.ObjectId;
  periodStart: Date;
  periodEnd: Date;
  /** When it was applied. */
  at?: Date;
}

/** Collection `owner_subscriptions`. Every subscription an owner ever had is kept; at most one is active. */
export interface IOwnerSubscription extends Document {
  ownerId: Types.ObjectId;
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
  refusedPayments?: Types.ObjectId[];
  endedAt?: Date;
  endedReason?: string;
  /** The payment this plan was ended to make way for. It comes back if that payment is refused. */
  endedForPayment?: Types.ObjectId;
  createdAt: Date;
  updatedAt: Date;
}

const subscriptionSchema = new Schema<IOwnerSubscription>(
  {
    ownerId: { type: Schema.Types.ObjectId, required: true, index: true },
    planType: { type: String, enum: PLAN_MODELS, required: true },
    status: { type: String, enum: SUBSCRIPTION_STATUSES, required: true, default: "pending" },
    pricing: {
      planVersion: { type: Number, required: true },
      monthlyAmountPaise: { type: Number },
      commissionPercent: { type: Number },
    },
    paymentStatus: { type: String, enum: ["not_required", "unpaid", "paid"], required: true },
    renewalStatus: { type: String, enum: RENEWAL_STATUSES, required: true, default: "not_applicable" },
    startDate: Date,
    expiryDate: Date,
    agreementAcceptedAt: Date,
    agreementVersion: String,
    cancelledAt: Date,
    // Written in the same update as the change it stands for. No default: only payments add to them.
    appliedPayments: { type: [new Schema({ paymentId: Schema.Types.ObjectId, periodStart: Date, periodEnd: Date, at: Date }, { _id: false })], default: undefined },
    refusedPayments: { type: [Schema.Types.ObjectId], default: undefined },
    endedAt: Date,
    endedReason: String,
    endedForPayment: Schema.Types.ObjectId,
  },
  { timestamps: true, collection: "owner_subscriptions" },
);
// One active and one pending subscription per owner, enforced by the database, not just by the service.
subscriptionSchema.index({ ownerId: 1 }, { unique: true, partialFilterExpression: { status: "active" }, name: "one_active_per_owner" });
subscriptionSchema.index({ ownerId: 1 }, { unique: true, partialFilterExpression: { status: "pending" }, name: "one_pending_per_owner" });
subscriptionSchema.index({ status: 1, planType: 1, expiryDate: 1 });
export const OwnerSubscription = defineModel<IOwnerSubscription>("OwnerSubscription", subscriptionSchema);

/** What this service keeps that used to be the server's. */
export const PLAN_DATA_MODELS = [SubscriptionPlan, OwnerSubscription];
