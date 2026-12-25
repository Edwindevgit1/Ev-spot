import type { Types } from "mongoose";
import type { PlanModel } from "../../payments/domain/plan-model";
import type { PaymentKind } from "../../payments/domain/subscription-payment";

/** A subscription as far as charging for a month of it goes. */
export interface PlanSnapshot {
  _id: Types.ObjectId;
  ownerId: Types.ObjectId;
  planType: PlanModel;
  status: "pending" | "active" | "expired" | "ended";
  expiryDate?: Date;
  /** The price the owner agreed to. */
  pricing: { monthlyAmountPaise?: number };
}

/** A payment of this service, as the plan needs to know it. */
export interface PlanPaymentRef {
  paymentId: Types.ObjectId;
  ownerId: Types.ObjectId;
  subscriptionId: Types.ObjectId;
  kind: PaymentKind;
  createdAt: Date;
  /** The month it was opened for, "initial" or "renew-<expiry>". Absent on gateway orders from before orders named it. */
  period?: string;
  /** Without a period only: whether another payment for this plan was marked paid since this one was made. */
  otherPaidSince?: boolean;
}

export interface AppliedPayment {
  paymentId: Types.ObjectId;
  periodStart: Date;
  periodEnd: Date;
  at?: Date;
}

/** What shows which payments a plan took. */
export interface PlanRecords {
  planType: PlanModel;
  startDate?: Date;
  expiryDate?: Date;
  appliedPayments?: AppliedPayment[];
  refusedPayments?: Types.ObjectId[];
}

export interface CommissionTerms {
  subscriptionId: Types.ObjectId;
  percent: number;
}

/** A subscription as the subscription service describes it. Passed on to the owner as it is. */
export interface PlanDescription {
  id: string;
  ownerId: string;
  model: PlanModel;
  status: "pending" | "active" | "expired" | "ended";
  pricing: { planVersion: number; monthlyAmountPaise: number | null; commissionPercent: number | null };
  paymentStatus: "not_required" | "unpaid" | "paid";
  renewalStatus: "not_applicable" | "scheduled" | "due" | "lapsed";
  startDate: string | null;
  expiryDate: string | null;
  agreementAcceptedAt: string | null;
  /** Set when a fixed plan was cancelled: it runs to the end of its paid month and does not renew. */
  cancelledAt: string | null;
  endedAt: string | null;
  endedReason: string | null;
  createdAt: string;
}

/**
 * What this service asks of the subscription service, which owns plans and subscriptions. A refusal is an AppError; no answer
 * is a SubscriptionUnavailableError and says nothing about the plan, so nothing is ever given up or returned because of it.
 */
export abstract class SubscriptionClient {
  /** Before money is taken: the owner may have a plan. Refused otherwise. */
  abstract prepareToPay(ownerId: string): Promise<void>;

  /** The pending fixed selection to be paid, at the price the owner saw. */
  abstract pendingForPayment(ownerId: string, subscriptionId: string): Promise<PlanSnapshot>;

  /** The active fixed plan whose next month may be paid now. */
  abstract renewable(ownerId: string): Promise<PlanSnapshot>;

  /** Whether the month the payment was made for can still be given. */
  abstract stillDue(ref: PlanPaymentRef): Promise<boolean>;

  /** Activates or extends the plan for this payment, once. Null when the plan refuses it, which is final. */
  abstract applyPayment(ref: PlanPaymentRef): Promise<AppliedPayment | null>;

  abstract describe(subscriptionId: string): Promise<PlanDescription | null>;

  abstract records(subscriptionId: string): Promise<PlanRecords | null>;

  /** Null when the platform takes no commission from this owner. */
  abstract commissionTerms(ownerId: string): Promise<CommissionTerms | null>;
}
