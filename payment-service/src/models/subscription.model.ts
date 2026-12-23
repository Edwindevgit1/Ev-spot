import { type Document, type Model, Schema, type Types } from "mongoose";
import { CAPTURE_REVIEW_REASONS, PAYMENT_MODES, type CaptureReviewReason, type PaymentMode } from "../constants/subscription.constants";
import { defineModel } from "../utils/defineModel";

export const PLAN_MODELS = ["fixed", "commission"] as const;
export type PlanModel = (typeof PLAN_MODELS)[number];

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

export const SUBSCRIPTION_STATUSES = ["pending", "active", "expired", "ended"] as const;
/** pending: chosen but not paid or accepted. active. expired: a fixed period that ran out. ended: replaced by another plan or abandoned. */
export type SubscriptionStatus = (typeof SUBSCRIPTION_STATUSES)[number];
export const RENEWAL_STATUSES = ["not_applicable", "scheduled", "due", "lapsed"] as const;
export type RenewalStatus = (typeof RENEWAL_STATUSES)[number];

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
  /** The wallet payments that activated or extended this plan, and those it refused (their money is returned). */
  appliedPayments?: IAppliedPayment[];
  refusedPayments?: Types.ObjectId[];
  endedAt?: Date;
  endedReason?: string;
  /** The wallet payment this plan was ended to make way for. It comes back if that payment is refused. */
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
    // Written in the same update as the change it stands for. No default: only wallet payments add to them.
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

export const SUBSCRIPTION_PAYMENT_STATUSES = ["created", "paid", "failed"] as const;
export type SubscriptionPaymentStatus = (typeof SUBSCRIPTION_PAYMENT_STATUSES)[number];

/** Collection `subscription_payments`. One row per attempt to pay a monthly fee. */
export interface ISubscriptionPayment extends Document {
  ownerId: Types.ObjectId;
  subscriptionId: Types.ObjectId;
  kind: "initial" | "renewal";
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

const paymentSchema = new Schema<ISubscriptionPayment>(
  {
    ownerId: { type: Schema.Types.ObjectId, required: true, index: true },
    subscriptionId: { type: Schema.Types.ObjectId, required: true, index: true },
    kind: { type: String, enum: ["initial", "renewal"], required: true },
    amountPaise: { type: Number, required: true, min: 1 },
    status: { type: String, enum: SUBSCRIPTION_PAYMENT_STATUSES, required: true, default: "created" },
    provider: { type: String, required: true },
    providerOrderId: { type: String, required: true, unique: true },
    // The same gateway payment can never buy two months.
    providerPaymentId: { type: String, unique: true, sparse: true },
    failureReason: String,
    // No default: an older record must go on saying nothing.
    mode: { type: String, enum: PAYMENT_MODES },
    currency: String,
    period: String,
    capturedAt: Date,
    returnedAt: Date,
    recoveryTriedAt: Date,
    extraCaptures: { type: [new Schema({ providerPaymentId: String, capturedAt: Date, returnedAt: Date }, { _id: false })], default: undefined },
    paidAt: Date,
    periodStart: Date,
    periodEnd: Date,
  },
  { timestamps: true, collection: "subscription_payments" },
);
paymentSchema.index({ createdAt: -1 });
export const SubscriptionPayment = defineModel<ISubscriptionPayment>("SubscriptionPayment", paymentSchema);

/**
 * Collection `revenue_entries`. The platform's revenue: one line per paid subscription payment, whether paid from the
 * owner's wallet or through a gateway. `paymentId` is unique, so a payment is counted once. The revenue wallet's balance
 * is the sum of these lines.
 */
export interface IRevenueEntry extends Document {
  paymentId: Types.ObjectId;
  ownerId: Types.ObjectId;
  subscriptionId: Types.ObjectId;
  kind: "initial" | "renewal";
  planType: PlanModel;
  amountPaise: number;
  /** Copied from the payment. Absent on older lines. */
  mode?: PaymentMode;
  /** Set on a line added later by revenue recovery. */
  recoveredAt?: Date;
  createdAt: Date;
  updatedAt: Date;
}

const revenueSchema = new Schema<IRevenueEntry>(
  {
    paymentId: { type: Schema.Types.ObjectId, required: true, unique: true },
    ownerId: { type: Schema.Types.ObjectId, required: true, index: true },
    subscriptionId: { type: Schema.Types.ObjectId, required: true },
    kind: { type: String, enum: ["initial", "renewal"], required: true },
    planType: { type: String, enum: PLAN_MODELS, required: true },
    amountPaise: { type: Number, required: true, min: 1 },
    mode: { type: String, enum: PAYMENT_MODES },
    recoveredAt: Date,
  },
  { timestamps: true, collection: "revenue_entries" },
);
revenueSchema.index({ createdAt: -1 });
export const RevenueEntry = defineModel<IRevenueEntry>("RevenueEntry", revenueSchema);

export interface ICommissionAdjustment {
  refundedPaise: number;
  commissionReversedPaise: number;
  at: Date;
}

/**
 * Collection `commission_transactions`. The platform's cut of one paid charging transaction.
 * `bookingId` is unique, so a session can be charged commission only once however many times it is processed. It holds the id
 * of the session the commission is for: a booking's id, or (since walk-ins pay commission too) a walk-in's. The two kinds of
 * id never collide (they are ObjectIds), and `sessionKind` says which one it is. Records made before it existed have none: they are bookings.
 */
export interface ICommissionTransaction extends Document {
  ownerId: Types.ObjectId;
  subscriptionId: Types.ObjectId;
  bookingId: Types.ObjectId;
  /** Which kind of session `bookingId` is. Absent on older records, which are bookings. */
  sessionKind?: "booking" | "walk_in";
  stationId: Types.ObjectId;
  driverId: Types.ObjectId;
  /** What the driver paid for the charging transaction. */
  grossPaise: number;
  /** The percentage from the owner's agreed snapshot. */
  commissionPercent: number;
  /** The commission originally calculated on the gross amount. */
  originalCommissionPaise: number;
  /** The commission still due after refunds. */
  commissionPaise: number;
  /** What the owner keeps, after refunds. */
  ownerNetPaise: number;
  /** Total refunded to the driver after the payment. */
  refundedPaise: number;
  status: "accrued" | "partially_refunded" | "reversed";
  /**
   * How the owner's share reached them. Money moves through the platform wallet ledger: the owner's wallet is credited
   * with the net amount only, so the commission is retained by the platform at the moment of payment.
   */
  settlement: "retained" | "pending_owner_credit";
  ownerWalletTransactionId?: string;
  /** "simulated" while payments are pretend. Absent: unclassified. Never taken to be real money. */
  mode?: PaymentMode;
  adjustments: ICommissionAdjustment[];
  createdAt: Date;
  updatedAt: Date;
}

const commissionSchema = new Schema<ICommissionTransaction>(
  {
    ownerId: { type: Schema.Types.ObjectId, required: true, index: true },
    subscriptionId: { type: Schema.Types.ObjectId, required: true },
    bookingId: { type: Schema.Types.ObjectId, required: true, unique: true },
    sessionKind: { type: String, enum: ["booking", "walk_in"] },
    stationId: { type: Schema.Types.ObjectId, required: true },
    driverId: { type: Schema.Types.ObjectId, required: true },
    grossPaise: { type: Number, required: true, min: 1 },
    commissionPercent: { type: Number, required: true },
    originalCommissionPaise: { type: Number, required: true, min: 0 },
    commissionPaise: { type: Number, required: true, min: 0 },
    ownerNetPaise: { type: Number, required: true, min: 0 },
    refundedPaise: { type: Number, required: true, default: 0, min: 0 },
    status: { type: String, enum: ["accrued", "partially_refunded", "reversed"], required: true, default: "accrued" },
    settlement: { type: String, enum: ["retained", "pending_owner_credit"], required: true, default: "pending_owner_credit" },
    ownerWalletTransactionId: String,
    mode: { type: String, enum: ["simulated", "live"] },
    adjustments: { type: [{ refundedPaise: Number, commissionReversedPaise: Number, at: Date, _id: false }], default: [] },
  },
  { timestamps: true, collection: "commission_transactions" },
);
commissionSchema.index({ createdAt: -1 });
export const CommissionTransaction = defineModel<ICommissionTransaction>("CommissionTransaction", commissionSchema);

/**
 * Collection `gateway_capture_reviews`. A capture the gateway reported that could not be acted on, kept for a person to look at.
 * Nothing here moves money. One row per order, gateway payment and reason, however often it is reported.
 */
export interface IGatewayCaptureReview extends Document {
  orderId: string;
  providerPaymentId: string;
  reason: CaptureReviewReason;
  /** The payment record of the order, when there is one. */
  paymentId?: Types.ObjectId;
  ownerId?: Types.ObjectId;
  /** As reported, when it was reported. */
  amountPaise?: number;
  currency?: string;
  createdAt: Date;
}

const captureReviewSchema = new Schema<IGatewayCaptureReview>(
  {
    orderId: { type: String, default: "" },
    providerPaymentId: { type: String, default: "" },
    reason: { type: String, enum: CAPTURE_REVIEW_REASONS, required: true },
    paymentId: Schema.Types.ObjectId,
    ownerId: Schema.Types.ObjectId,
    amountPaise: Number,
    currency: String,
  },
  { timestamps: { createdAt: true, updatedAt: false }, collection: "gateway_capture_reviews" },
);
captureReviewSchema.index({ orderId: 1, providerPaymentId: 1, reason: 1 }, { unique: true });
export const GatewayCaptureReview = defineModel<IGatewayCaptureReview>("GatewayCaptureReview", captureReviewSchema);

/** Collection `gateway_payment_claims`. Which payment record a gateway payment id belongs to: one, for good. */
export interface IGatewayPaymentClaim {
  providerPaymentId: string;
  paymentId: Types.ObjectId;
}

const paymentClaimSchema = new Schema<IGatewayPaymentClaim>(
  { providerPaymentId: { type: String, required: true, unique: true }, paymentId: { type: Schema.Types.ObjectId, required: true } },
  { timestamps: { createdAt: true, updatedAt: false }, collection: "gateway_payment_claims" },
);
export const GatewayPaymentClaim = defineModel<IGatewayPaymentClaim>("GatewayPaymentClaim", paymentClaimSchema);

/** Everything this service took over from the server, and what stops plan money being taken, recorded or counted twice. */
export const PAYMENT_MODELS = [SubscriptionPlan, OwnerSubscription, SubscriptionPayment, RevenueEntry, CommissionTransaction, GatewayCaptureReview, GatewayPaymentClaim] as unknown as Model<unknown>[];
