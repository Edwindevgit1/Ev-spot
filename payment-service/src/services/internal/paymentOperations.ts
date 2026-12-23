/*
 * What the other services may ask of this one: a fixed list, nothing else. The booking service asks what the platform keeps
 * of a session; the server the dashboard's figures; the subscription service what an owner's plan pages show of money, and
 * tells it when a selection is over.
 */
import mongoose from "mongoose";
import type { PaymentFiguresRepository } from "../../repositories/paymentFigures.repository";
import type { PaymentRepository } from "../../repositories/payment.repository";
import type { CommissionService } from "../payment/commission.service";
import type { PlanPaymentService } from "../payment/planPayment.service";

export type PaymentOperation = (...args: any[]) => Promise<unknown>;

/** The collections that moved to the subscription service. Until they are copied there, their count says so. */
const MOVED = ["subscription_plans", "owner_subscriptions"];

export function paymentOperations(commission: CommissionService, figures: PaymentFiguresRepository, repo: PaymentRepository, payments: PlanPaymentService): ReadonlyMap<string, PaymentOperation> {
  return new Map<string, PaymentOperation>([
    ["commission.split", (session, grossPaise) => commission.split(session, grossPaise)],
    ["commission.decideFor", (session, grossPaise) => commission.decideFor(session, grossPaise)],
    ["commission.findFor", (sessionId) => commission.findFor(sessionId)],
    ["commission.markCredited", (recordId, walletTransactionId) => commission.markCredited(recordId, walletTransactionId)],
    ["payments.view", (subscriptionId) => payments.view(subscriptionId ? String(subscriptionId) : null)],
    ["payments.list", (ownerId) => payments.listFor(String(ownerId))],
    ["payments.abandon", (subscriptionId, reason) => payments.abandon(String(subscriptionId), String(reason))],
    ["figures.totals", async () => ({ revenue: await repo.revenueTotals(), commission: await repo.commissionTotalsByMode() })],
    ["plans.legacyCount", async () => (await Promise.all(MOVED.map((name) => mongoose.connection.db!.collection(name).countDocuments()))).reduce((a, b) => a + b, 0)],
    ["figures.revenueByMode", () => figures.revenueByMode()],
    ["figures.commissionByMode", () => figures.commissionByMode()],
    ["figures.dailyRevenue", (since) => figures.dailyRevenue(since)],
    ["figures.dailyCommission", (since) => figures.dailyCommission(since)],
    ["figures.recentRevenue", (limit) => figures.recentRevenue(limit)],
    ["figures.recentCommissions", (limit) => figures.recentCommissions(limit)],
  ]);
}

/** Documents (also nested in an answer) as plain objects, with their ids and times kept as they are. */
export function plain(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(plain);
  if (value instanceof mongoose.Document) return plain(value.toObject());
  if (value && typeof value === "object" && (Object.getPrototypeOf(value) === Object.prototype || Object.getPrototypeOf(value) === null)) {
    return Object.fromEntries(Object.entries(value).map(([k, v]) => [k, plain(v)]));
  }
  return value;
}
