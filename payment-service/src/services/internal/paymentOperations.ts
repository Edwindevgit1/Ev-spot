/*
 * What the other services may ask of this one: a fixed list, nothing else. The booking service asks what the platform keeps
 * of a session and whether an owner may work; the server which owners are live (for the map) and the dashboard's figures.
 */
import mongoose from "mongoose";
import type { PaymentFiguresRepository } from "../../repositories/paymentFigures.repository";
import type { CommissionService } from "../subscription/commission.service";
import { liveOwners, ownerHasLiveSubscription } from "../subscription/ownerAccess";

export type PaymentOperation = (...args: any[]) => Promise<unknown>;

export function paymentOperations(commission: CommissionService, figures: PaymentFiguresRepository): ReadonlyMap<string, PaymentOperation> {
  return new Map<string, PaymentOperation>([
    ["commission.split", (session, grossPaise) => commission.split(session, grossPaise)],
    ["commission.decideFor", (session, grossPaise) => commission.decideFor(session, grossPaise)],
    ["commission.findFor", (sessionId) => commission.findFor(sessionId)],
    ["commission.markCredited", (recordId, walletTransactionId) => commission.markCredited(recordId, walletTransactionId)],
    ["subscriptions.ownerHasLiveSubscription", (ownerId) => ownerHasLiveSubscription(ownerId)],
    ["subscriptions.liveOwners", () => liveOwners()],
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
