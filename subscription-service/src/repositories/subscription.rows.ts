/* Between table rows and records. Dates and ids inside the JSON columns are kept as text. */
import { ObjectId } from "bson";
import type { IAppliedPayment, IOwnerSubscription, ISubscriptionPlan } from "../models/subscription.model";

export const newId = (): string => new ObjectId().toHexString();
export const oid = (value: string): ObjectId => new ObjectId(value);

/** Leaves out what is not set, so a record says only what it knows. */
const defined = <T extends object>(o: T): T => Object.fromEntries(Object.entries(o).filter(([, v]) => v !== undefined && v !== null)) as T;

export interface PlanRow {
  id: string;
  plan_type: ISubscriptionPlan["planType"];
  enabled: boolean;
  monthly_amount_paise: number | null;
  commission_percent: number | null;
  version: number;
  updated_by: string | null;
  created_at: Date;
  updated_at: Date;
}

export const planFrom = (r: PlanRow): ISubscriptionPlan =>
  defined({
    _id: oid(r.id),
    planType: r.plan_type,
    enabled: r.enabled,
    monthlyAmountPaise: r.monthly_amount_paise ?? undefined,
    commissionPercent: r.commission_percent ?? undefined,
    version: r.version,
    updatedBy: r.updated_by ? oid(r.updated_by) : undefined,
    createdAt: r.created_at,
    updatedAt: r.updated_at,
  });

export interface SubscriptionRow {
  id: string;
  owner_id: string;
  plan_type: IOwnerSubscription["planType"];
  status: IOwnerSubscription["status"];
  pricing: IOwnerSubscription["pricing"];
  payment_status: IOwnerSubscription["paymentStatus"];
  renewal_status: IOwnerSubscription["renewalStatus"];
  start_date: Date | null;
  expiry_date: Date | null;
  agreement_accepted_at: Date | null;
  agreement_version: string | null;
  cancelled_at: Date | null;
  applied_payments: { paymentId: string; periodStart: string; periodEnd: string; at?: string }[] | null;
  refused_payments: string[] | null;
  ended_at: Date | null;
  ended_reason: string | null;
  ended_for_payment: string | null;
  created_at: Date;
  updated_at: Date;
}

const appliedFrom = (a: NonNullable<SubscriptionRow["applied_payments"]>[number]): IAppliedPayment =>
  defined({ paymentId: oid(a.paymentId), periodStart: new Date(a.periodStart), periodEnd: new Date(a.periodEnd), at: a.at ? new Date(a.at) : undefined });

export const appliedTo = (a: IAppliedPayment) => ({
  paymentId: String(a.paymentId),
  periodStart: a.periodStart.toISOString(),
  periodEnd: a.periodEnd.toISOString(),
  ...(a.at ? { at: a.at.toISOString() } : {}),
});

export const subscriptionFrom = (r: SubscriptionRow): IOwnerSubscription =>
  defined({
    _id: oid(r.id),
    ownerId: oid(r.owner_id),
    planType: r.plan_type,
    status: r.status,
    pricing: r.pricing,
    paymentStatus: r.payment_status,
    renewalStatus: r.renewal_status,
    startDate: r.start_date ?? undefined,
    expiryDate: r.expiry_date ?? undefined,
    agreementAcceptedAt: r.agreement_accepted_at ?? undefined,
    agreementVersion: r.agreement_version ?? undefined,
    cancelledAt: r.cancelled_at ?? undefined,
    appliedPayments: r.applied_payments?.map(appliedFrom),
    refusedPayments: r.refused_payments?.map(oid),
    endedAt: r.ended_at ?? undefined,
    endedReason: r.ended_reason ?? undefined,
    endedForPayment: r.ended_for_payment ? oid(r.ended_for_payment) : undefined,
    createdAt: r.created_at,
    updatedAt: r.updated_at,
  });

/** The column that keeps each field a caller may set. */
export const COLUMNS = {
  status: "status",
  paymentStatus: "payment_status",
  renewalStatus: "renewal_status",
  startDate: "start_date",
  expiryDate: "expiry_date",
  agreementAcceptedAt: "agreement_accepted_at",
  agreementVersion: "agreement_version",
  cancelledAt: "cancelled_at",
  endedAt: "ended_at",
  endedReason: "ended_reason",
  endedForPayment: "ended_for_payment",
  enabled: "enabled",
  monthlyAmountPaise: "monthly_amount_paise",
  commissionPercent: "commission_percent",
  updatedBy: "updated_by",
} as const;

/** `column = $n` for each field given, and their values. Only the fields above can be set. */
export function assignments(set: Record<string, unknown>, values: unknown[]): string[] {
  return Object.entries(set).map(([field, value]) => {
    const column = COLUMNS[field as keyof typeof COLUMNS];
    if (!column) throw new Error(`Cannot set ${field}`);
    return `${column} = $${values.push(value instanceof ObjectId || (value as { _bsontype?: string })?._bsontype === "ObjectId" ? String(value) : value)}`;
  });
}
