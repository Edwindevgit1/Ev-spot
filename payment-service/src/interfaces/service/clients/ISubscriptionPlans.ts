import type { Types } from "mongoose";
import type { ISubscriptionDTO } from "../../../dtos/payment.dto";
import type { PlanModel } from "../../../models/payment.model";

/** A subscription as far as charging for a month of it goes. */
export interface IPlanSnapshot {
  _id: Types.ObjectId;
  ownerId: Types.ObjectId;
  planType: PlanModel;
  status: "pending" | "active" | "expired" | "ended";
  expiryDate?: Date;
  /** The price the owner agreed to. */
  pricing: { monthlyAmountPaise?: number };
}

/** A payment of this service, as the plan needs to know it. */
export interface IPlanPaymentRef {
  paymentId: Types.ObjectId;
  ownerId: Types.ObjectId;
  subscriptionId: Types.ObjectId;
  kind: "initial" | "renewal";
  createdAt: Date;
  /** The month it was opened for, "initial" or "renew-<expiry>". Absent on gateway orders from before orders named it. */
  period?: string;
  /** Without a period only: whether another payment for this plan was marked paid since this one was made. */
  otherPaidSince?: boolean;
}

export interface IAppliedPayment {
  paymentId: Types.ObjectId;
  periodStart: Date;
  periodEnd: Date;
  at?: Date;
}

/** What shows which payments a plan took. */
export interface IPlanRecords {
  planType: PlanModel;
  startDate?: Date;
  expiryDate?: Date;
  appliedPayments?: IAppliedPayment[];
  refusedPayments?: Types.ObjectId[];
}

export interface ICommissionTerms {
  subscriptionId: Types.ObjectId;
  percent: number;
}

/**
 * What this service asks of the subscription service, which owns plans and subscriptions. A refusal is an AppError; no answer
 * is a SubscriptionUnavailableError and says nothing about the plan, so nothing is ever given up or returned because of it.
 */
export interface ISubscriptionPlans {
  /** Before money is taken: the owner may have a plan. Refused otherwise. */
  prepareToPay(ownerId: string): Promise<void>;
  /** The pending fixed selection to be paid, at the price the owner saw. */
  pendingForPayment(ownerId: string, subscriptionId: string): Promise<IPlanSnapshot>;
  /** The active fixed plan whose next month may be paid now. */
  renewable(ownerId: string): Promise<IPlanSnapshot>;
  /** Whether the month the payment was made for can still be given. */
  stillDue(ref: IPlanPaymentRef): Promise<boolean>;
  /** Activates or extends the plan for this payment, once. Null when the plan refuses it, which is final. */
  applyPayment(ref: IPlanPaymentRef): Promise<IAppliedPayment | null>;
  describe(subscriptionId: string): Promise<ISubscriptionDTO | null>;
  records(subscriptionId: string): Promise<IPlanRecords | null>;
  /** Null when the platform takes no commission from this owner. */
  commissionTerms(ownerId: string): Promise<ICommissionTerms | null>;
}
