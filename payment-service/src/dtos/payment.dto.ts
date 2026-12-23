import type { PaymentMode } from "../constants/payment.constants";
import type { PlanModel, SubscriptionPaymentStatus } from "../models/payment.model";

/** Every amount in these DTOs is in paise, like the wallet. */

/** A subscription as the subscription service describes it. Passed on to the owner as it is. */
export interface ISubscriptionDTO {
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
