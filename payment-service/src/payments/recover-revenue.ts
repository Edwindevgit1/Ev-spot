/*
 * Adds the platform revenue line that a paid plan payment is missing. Older code marked a payment "paid" before it activated
 * the plan and wrote revenue last, so "paid" alone proves nothing: a line is added only where the plan's own records show
 * that this payment bought the month. Everything else is left for a person. Safe to repeat: one line per payment, by the
 * unique index on paymentId. It writes nothing unless told to.
 */
import type { Model } from "mongoose";
import type { PlanRecords, SubscriptionClient } from "../clients/subscription/subscription.client";
import type { PaymentMode } from "./domain/payment-mode";
import type { SubscriptionPayment } from "./domain/subscription-payment";
import type { RevenueEntrySchemaClass } from "./infrastructure/persistence/document/entities/revenue-entry.schema";
import type { SubscriptionPaymentSchemaClass } from "./infrastructure/persistence/document/entities/subscription-payment.schema";

export type ActivationEvidence = "applied" | "start_date" | "expiry_date" | "next_renewal";

export interface RecoveryLine {
  paymentId: string;
  ownerId: string;
  amountPaise: number;
  mode: PaymentMode | null;
}

export interface RevenueRecovery {
  /** Paid, without a revenue line, and shown to have activated or extended its plan. */
  proven: (RecoveryLine & { evidence: ActivationEvidence })[];
  /** Paid, without a revenue line, and nothing shows that the plan took it. Never given one. */
  unproven: RecoveryLine[];
  /** Lines added by this run. */
  added: number;
}

/**
 * What shows that a paid payment activated or extended its plan, or null. Dates are compared to the millisecond: they were
 * copied from the payment to the plan, so anything near but different was written by something else.
 */
export function activationEvidence(payment: SubscriptionPayment, sub: PlanRecords | null, paidOnSamePlan: SubscriptionPayment[]): ActivationEvidence | null {
  if (!sub || sub.planType !== "fixed") return null;
  const id = payment._id.toString();
  if (sub.appliedPayments?.some((a) => a.paymentId.toString() === id)) return "applied";
  if (sub.refusedPayments?.some((p) => p.toString() === id)) return null;
  const start = payment.periodStart?.getTime();
  const end = payment.periodEnd?.getTime();
  if (start === undefined || end === undefined) return null;
  const others = paidOnSamePlan.filter((p) => p._id.toString() !== id);
  // Two payments recorded for one month: the dates cannot say which of them bought it.
  if (others.some((p) => p.periodEnd?.getTime() === end || (payment.kind === "initial" && p.kind === "initial" && p.periodStart?.getTime() === start))) return null;
  if (payment.kind === "initial" && sub.startDate?.getTime() === start) return "start_date";
  if (payment.kind === "renewal" && sub.expiryDate?.getTime() === end) return "expiry_date";
  // A later renewal began where this month ended, which it only could if the plan then ran to that moment.
  if (others.some((p) => p.kind === "renewal" && p.periodStart?.getTime() === end)) return "next_renewal";
  return null;
}

interface RecoveryOptions {
  apply: boolean;
  plans: Pick<SubscriptionClient, "records">;
  payments: Model<SubscriptionPaymentSchemaClass>;
  revenue: Model<RevenueEntrySchemaClass>;
}

export async function recoverRevenue({ apply, plans, payments, revenue }: RecoveryOptions): Promise<RevenueRecovery> {
  if (apply && !(await revenue.collection.indexes()).some((i) => i.unique && JSON.stringify(i.key) === JSON.stringify({ paymentId: 1 })))
    throw new Error("revenue_entries has no unique index on paymentId, so a line could be added twice. Start the payment service once, then run this again.");

  const missing = await payments.aggregate<SubscriptionPayment>([
    { $match: { status: "paid" } },
    { $lookup: { from: revenue.collection.name, localField: "_id", foreignField: "paymentId", as: "lines" } },
    { $match: { lines: { $size: 0 } } },
    { $sort: { _id: 1 } },
  ]);

  const result: RevenueRecovery = { proven: [], unproven: [], added: 0 };
  for (const payment of missing) {
    const [sub, siblings] = await Promise.all([
      plans.records(payment.subscriptionId.toString()),
      payments.find({ subscriptionId: payment.subscriptionId, status: "paid" }).lean<SubscriptionPayment[]>(),
    ]);
    const line: RecoveryLine = { paymentId: payment._id.toString(), ownerId: payment.ownerId.toString(), amountPaise: payment.amountPaise, mode: payment.mode ?? null };
    const evidence = payment.amountPaise > 0 ? activationEvidence(payment, sub, siblings) : null;
    if (!evidence) {
      result.unproven.push(line);
      continue;
    }
    result.proven.push({ ...line, evidence });
    if (!apply) continue;
    // Dated when the money was paid, not when it was recovered. A payment with no mode stays unclassified.
    const at = payment.paidAt ?? payment.updatedAt;
    const written = await revenue.collection
      .updateOne(
        { paymentId: payment._id },
        {
          $setOnInsert: {
            ownerId: payment.ownerId,
            subscriptionId: payment.subscriptionId,
            kind: payment.kind,
            planType: sub!.planType,
            amountPaise: payment.amountPaise,
            ...(payment.mode ? { mode: payment.mode } : {}),
            createdAt: at,
            updatedAt: at,
            recoveredAt: new Date(),
          },
        },
        { upsert: true },
      )
      .catch((e) => {
        // Added by another run at the same moment.
        if ((e as { code?: number }).code === 11000) return null;
        throw e;
      });
    result.added += written?.upsertedCount ?? 0;
  }
  return result;
}
