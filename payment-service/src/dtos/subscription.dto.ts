import type { PaymentMode } from "../constants/subscription.constants";
import type { IOwnerAccessDTO } from "../services/subscription/ownerAccess";
import type { PlanModel, RenewalStatus, SubscriptionPaymentStatus, SubscriptionStatus } from "../models/subscription.model";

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
  /** Null on records made before it was stored. */
  mode: PaymentMode | null;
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
  mode: PaymentMode | null;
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
  /** True while payments are simulated: the owner can complete or fail a payment without a real gateway. */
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

/** How one station owner stands with EV Spot, as the admin sees it on a station. */
export interface IAdminOwnerStandingDTO {
  ownerId: string;
  ownerStatus: string | null;
  blocked: boolean;
  subscription: ISubscriptionDTO | null;
  /** Whether the owner can operate now: stations on the map, bookings, sessions and payouts. */
  access: IOwnerAccessDTO;
}

export interface ISubscriptionSummaryDTO {
  /** Active excludes cancelled fixed plans, which still run to their month end and are counted here. */
  counts: { active: number; pending: number; expired: number; ended: number; cancelled: number };
  byModel: { fixed: number; commission: number };
  /** Real money only: revenue lines of live payments. */
  fixedRevenuePaise: number;
  fixedPaymentCount: number;
  /** Pretend money, and lines from before the mode was stored. Neither is part of fixedRevenuePaise. */
  simulatedRevenuePaise: number;
  unclassifiedRevenuePaise: number;
  commissionEarnedPaise: number;
  commissionGrossPaise: number;
  commissionCount: number;
  /** Pretend and unclassified commission. Neither is part of the three figures above, which are real money only. */
  simulatedCommissionPaise: number;
  unclassifiedCommissionPaise: number;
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
  mode: PaymentMode | null;
  createdAt: string;
}

export interface IMoneyTotalDTO {
  totalPaise: number;
  count: number;
}

/** A paid payment that has no revenue line, so it is in none of the revenue totals. */
export interface IMissingRevenueDTO {
  paymentId: string;
  ownerId: string;
  ownerName: string | null;
  kind: "initial" | "renewal";
  amountPaise: number;
  mode: PaymentMode | null;
  paidAt: string | null;
}

export interface IRevenueDTO {
  /** Real money collected from subscription payments, in paise: live lines only. */
  balancePaise: number;
  count: number;
  simulated: IMoneyTotalDTO;
  /** Lines from before the mode was stored. Not counted as real. */
  unclassified: IMoneyTotalDTO;
  entries: IRevenueEntryDTO[];
  missing: IMoneyTotalDTO & { payments: IMissingRevenueDTO[] };
}
