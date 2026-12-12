import { API_ROUTES } from "../../../constants/apiRoutes";
import api from "../../../services/api";
import type { ApiEnvelope } from "../../../types/auth.types";

export type PlanModel = "fixed" | "commission";
export type SubscriptionStatus = "pending" | "active" | "expired" | "ended";

/** Every amount is in paise, like the wallet. */
export interface Plan {
  model: PlanModel;
  enabled: boolean;
  monthlyAmountPaise: number | null;
  commissionPercent: number | null;
  version: number;
  terms: string[];
  updatedAt: string;
}

export interface Subscription {
  id: string;
  ownerId: string;
  model: PlanModel;
  status: SubscriptionStatus;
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

export type PaymentMode = "simulated" | "live";

export interface SubscriptionPayment {
  id: string;
  ownerId: string;
  subscriptionId: string;
  kind: "initial" | "renewal";
  amountPaise: number;
  status: "created" | "paid" | "failed";
  providerOrderId: string;
  providerPaymentId: string | null;
  /** Whether the money was real. Null on records made before it was stored. */
  mode?: PaymentMode | null;
  failureReason: string | null;
  paidAt: string | null;
  periodStart: string | null;
  periodEnd: string | null;
  createdAt: string;
  ownerName?: string;
  ownerEmail?: string;
}

export interface CommissionRecord {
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
  mode: PaymentMode | null;
  createdAt: string;
  ownerName?: string;
  ownerEmail?: string;
}

export interface SwitchRule {
  allowed: boolean;
  reason?: string;
}

/** What a station owner may do now. Everything is restricted without a live subscription. */
export interface OwnerAccess {
  receiveBookings: boolean;
  startSessions: boolean;
  receivePayouts: boolean;
  showOnMap: boolean;
}

export interface CurrentSubscription {
  access: OwnerAccess;
  active: Subscription | null;
  pending: Subscription | null;
  openPayment: SubscriptionPayment | null;
  nextRenewalDate: string | null;
  canRenew: boolean;
  switching: Record<PlanModel, SwitchRule>;
  testPaymentsEnabled: boolean;
  paymentsConfigured: boolean;
}

export interface OwnerPlans {
  plans: Plan[];
  current: CurrentSubscription;
}

export interface AdminOwnerSubscription {
  ownerId: string;
  name: string;
  email: string;
  blocked: boolean;
  ownerStatus: string | null;
  subscription: Subscription | null;
}

export interface SubscriptionSummary {
  /** Active excludes cancelled fixed plans, which are counted under cancelled until their month ends. */
  counts: { active: number; pending: number; expired: number; ended: number; cancelled: number };
  byModel: { fixed: number; commission: number };
  /** Real money only. Simulated and unclassified payments are given apart. */
  fixedRevenuePaise: number;
  fixedPaymentCount: number;
  simulatedRevenuePaise: number;
  unclassifiedRevenuePaise: number;
  commissionEarnedPaise: number;
  commissionGrossPaise: number;
  commissionCount: number;
  /** Not part of the three figures above, which are real money only. */
  simulatedCommissionPaise: number;
  unclassifiedCommissionPaise: number;
}

export const MODEL_LABEL: Record<PlanModel, string> = { fixed: "Fixed monthly plan", commission: "Commission-based plan" };

const R = API_ROUTES.OWNER_SUBSCRIPTION;
const A = API_ROUTES.ADMIN;
const data = <T>(res: { data: ApiEnvelope<T> }): T => res.data.data!;

// ---- station owner
export const getOwnerPlans = async (): Promise<OwnerPlans> => data(await api.get<ApiEnvelope<OwnerPlans>>(R.PLANS));
export const getCurrentSubscription = async (): Promise<CurrentSubscription> => data(await api.get<ApiEnvelope<CurrentSubscription>>(R.CURRENT));
export const getSubscriptionHistory = async (): Promise<{ subscriptions: Subscription[]; payments: SubscriptionPayment[] }> =>
  data(await api.get<ApiEnvelope<{ subscriptions: Subscription[]; payments: SubscriptionPayment[] }>>(R.HISTORY));
export const getOwnerCommissions = async (): Promise<{ commissions: CommissionRecord[]; totals: { grossPaise: number; commissionPaise: number; ownerNetPaise: number; count: number } }> =>
  data(await api.get<ApiEnvelope<{ commissions: CommissionRecord[]; totals: { grossPaise: number; commissionPaise: number; ownerNetPaise: number; count: number } }>>(R.COMMISSIONS));

export const selectPlan = async (model: PlanModel): Promise<Subscription> => data(await api.post<ApiEnvelope<{ subscription: Subscription }>>(R.SELECT, { model })).subscription;
export const acceptCommission = async (subscriptionId: string): Promise<Subscription> =>
  data(await api.post<ApiEnvelope<{ subscription: Subscription }>>(R.COMMISSION_ACCEPT, { subscriptionId, accept: true })).subscription;
export const startFixedPayment = async (subscriptionId: string): Promise<SubscriptionPayment> =>
  data(await api.post<ApiEnvelope<{ payment: SubscriptionPayment }>>(R.FIXED_PAY, { subscriptionId })).payment;
/** Cancels the owner's active plan (or pending selection). Returns the new subscription state. */
export const cancelSubscription = async (): Promise<CurrentSubscription> => data(await api.post<ApiEnvelope<CurrentSubscription>>(R.CANCEL));
/** Pays the pending fixed selection from the owner's wallet. The plan is active when this returns. */
export const payFixedFromWallet = async (subscriptionId: string): Promise<void> => {
  await api.post<ApiEnvelope<unknown>>(R.PAY_FROM_WALLET, { subscriptionId });
};
/** Pays the next month of the active fixed plan from the owner's wallet. */
export const renewFromWallet = async (): Promise<void> => {
  await api.post<ApiEnvelope<unknown>>(R.RENEW_FROM_WALLET);
};
export const startRenewal = async (): Promise<SubscriptionPayment> => data(await api.post<ApiEnvelope<{ payment: SubscriptionPayment }>>(R.RENEW)).payment;
export const completeTestPayment = async (paymentId: string, outcome: "success" | "failure"): Promise<{ payment: SubscriptionPayment; subscription: Subscription | null }> =>
  data(await api.post<ApiEnvelope<{ payment: SubscriptionPayment; subscription: Subscription | null }>>(R.paymentTest(paymentId), { outcome }));

// ---- admin
export const getAdminPlans = async (): Promise<Plan[]> => data(await api.get<ApiEnvelope<{ plans: Plan[] }>>(A.SUBSCRIPTION_PLANS)).plans;
/** The admin types rupees; the server stores paise. */
export const savePlanPrice = async (model: PlanModel, price: { monthlyAmountRupees?: number; commissionPercent?: number }): Promise<Plan> =>
  data(await api.put<ApiEnvelope<{ plan: Plan }>>(A.subscriptionPlan(model), price)).plan;
export const setPlanEnabled = async (model: PlanModel, enabled: boolean): Promise<Plan> => data(await api.patch<ApiEnvelope<{ plan: Plan }>>(A.subscriptionPlanEnabled(model), { enabled })).plan;
/** One paid subscription payment, as the platform's revenue. */
export interface RevenueEntry {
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
export interface MoneyTotal {
  totalPaise: number;
  count: number;
}
/** A paid payment that has no revenue record, so it is in none of the revenue totals. */
export interface MissingRevenue {
  paymentId: string;
  ownerId: string;
  ownerName: string | null;
  kind: "initial" | "renewal";
  amountPaise: number;
  mode: PaymentMode | null;
  paidAt: string | null;
}
export interface RevenueWallet {
  /** Real money collected. */
  balancePaise: number;
  count: number;
  simulated: MoneyTotal;
  unclassified: MoneyTotal;
  entries: RevenueEntry[];
  missing: MoneyTotal & { payments: MissingRevenue[] };
}
/** A record without a mode is unclassified, never real. */
export const modeLabel = (mode: PaymentMode | null | undefined): string => (mode === "live" ? "Real" : mode === "simulated" ? "Simulated" : "Unclassified");
export const getAdminRevenue = async (): Promise<RevenueWallet> => data(await api.get<ApiEnvelope<RevenueWallet>>(A.SUBSCRIPTION_REVENUE));
export const getAdminSummary = async (): Promise<SubscriptionSummary> => data(await api.get<ApiEnvelope<SubscriptionSummary>>(A.SUBSCRIPTION_SUMMARY));
export const getAdminOwnerSubscriptions = async (): Promise<AdminOwnerSubscription[]> => data(await api.get<ApiEnvelope<{ owners: AdminOwnerSubscription[] }>>(A.SUBSCRIPTION_OWNERS)).owners;
export const getAdminPayments = async (): Promise<SubscriptionPayment[]> => data(await api.get<ApiEnvelope<{ payments: SubscriptionPayment[] }>>(A.SUBSCRIPTION_PAYMENTS)).payments;
export const getAdminCommissions = async (): Promise<CommissionRecord[]> => data(await api.get<ApiEnvelope<{ commissions: CommissionRecord[] }>>(A.SUBSCRIPTION_COMMISSIONS)).commissions;

/** Dates are shown in India time, like bookings. */
export const formatDate = (iso: string | null): string =>
  iso ? new Intl.DateTimeFormat("en-IN", { day: "numeric", month: "short", year: "numeric", timeZone: "Asia/Kolkata" }).format(new Date(iso)) : "—";
export const formatDateTime = (iso: string | null): string =>
  iso ? new Intl.DateTimeFormat("en-IN", { day: "numeric", month: "short", year: "numeric", hour: "2-digit", minute: "2-digit", timeZone: "Asia/Kolkata" }).format(new Date(iso)) : "—";
