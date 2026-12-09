import type { IOwnerAccessDTO } from "../services/ownerAccess.js";
import type { PlanModel, RenewalStatus, SubscriptionPaymentStatus, SubscriptionStatus } from "../models/subscription.model.js";

/** Every amount in these DTOs is in paise, like the wallet. */
export interface IPlanDTO {
  model: PlanModel;
  enabled: boolean;
  monthlyAmountPaise: number | null;
  commissionPercent: number | null;
  version: number;
  terms: string[];
  updatedAt: string;
}

export interface ISubscriptionDTO {
  id: string;
  ownerId: string;
  model: PlanModel;
  status: SubscriptionStatus;
  pricing: { planVersion: number; monthlyAmountPaise: number | null; commissionPercent: number | null };
  paymentStatus: "not_required" | "unpaid" | "paid";
  renewalStatus: RenewalStatus;
  startDate: string | null;
  expiryDate: string | null;
  agreementAcceptedAt: string | null;
  /** Set when a fixed plan was cancelled: it runs to the end of its paid month and does not renew. */
  cancelledAt: string | null;
  endedAt: string | null;
  endedReason: string | null;
  createdAt: string;
}

export interface IPaymentDTO {
  id: string;
  ownerId: string;
  subscriptionId: string;
  kind: "initial" | "renewal";
  amountPaise: number;
  status: SubscriptionPaymentStatus;
  providerOrderId: string;
  providerPaymentId: string | null;
  failureReason: string | null;
  paidAt: string | null;
  periodStart: string | null;
  periodEnd: string | null;
  createdAt: string;
  ownerName?: string;
  ownerEmail?: string;
}

export interface ICommissionDTO {
  id: string;
  ownerId: string;
  bookingId: string;
  stationId: string;
  grossPaise: number;
  commissionPercent: number;
  originalCommissionPaise: number;
  commissionPaise: number;
  ownerNetPaise: number;
  refundedPaise: number;
  status: "accrued" | "partially_refunded" | "reversed";
  settlement: "retained" | "pending_owner_credit";
  createdAt: string;
  ownerName?: string;
  ownerEmail?: string;
}

export interface ISwitchRuleDTO {
  allowed: boolean;
  reason?: string;
}

export interface ICurrentSubscriptionDTO {
  /** What the owner can do right now. Restricted unless the owner has a live subscription. */
  access: IOwnerAccessDTO;
  active: ISubscriptionDTO | null;
  pending: ISubscriptionDTO | null;
  /** The unpaid payment of a pending fixed selection, or of an open renewal. */
  openPayment: IPaymentDTO | null;
  nextRenewalDate: string | null;
  canRenew: boolean;
  switching: Record<PlanModel, ISwitchRuleDTO>;
  /** True outside production: the owner can complete or fail a payment without a real gateway. */
  testPaymentsEnabled: boolean;
  paymentsConfigured: boolean;
}

export interface IOwnerPlansDTO {
  /** Only enabled, priced plans. */
  plans: IPlanDTO[];
  current: ICurrentSubscriptionDTO;
}

export interface IAdminOwnerSubscriptionDTO {
  ownerId: string;
  name: string;
  email: string;
  blocked: boolean;
  ownerStatus: string | null;
  subscription: ISubscriptionDTO | null;
}

export interface ISubscriptionSummaryDTO {
  /** Active excludes cancelled fixed plans, which still run to their month end and are counted here. */
  counts: { active: number; pending: number; expired: number; ended: number; cancelled: number };
  byModel: { fixed: number; commission: number };
  fixedRevenuePaise: number;
  fixedPaymentCount: number;
  commissionEarnedPaise: number;
  commissionGrossPaise: number;
  commissionCount: number;
}

/** One paid subscription payment, as the platform's revenue. */
export interface IRevenueEntryDTO {
  id: string;
  paymentId: string;
  ownerId: string;
  ownerName: string | null;
  ownerEmail: string | null;
  planType: PlanModel;
  kind: "initial" | "renewal";
  amountPaise: number;
  createdAt: string;
}

export interface IRevenueDTO {
  /** Everything subscription payments have brought in, in paise. */
  balancePaise: number;
  count: number;
  entries: IRevenueEntryDTO[];
}
