/*
 * What the other services may ask of this one: a fixed list, nothing else. The payment service asks before and after taking
 * money for a plan, for the commission an owner agreed to, and for the records its reconciliation report compares; the
 * booking service whether an owner may work; the station service which owners are live (for the map).
 */
import mongoose from "mongoose";
import { recordOperations } from "./recordOperations";
import type { PlanPaymentsService } from "../subscription/planPayments.service";
import { liveOwners, ownerHasLiveSubscription } from "../subscription/ownerAccess";
import type { SubscriptionService } from "../subscription/subscription.service";

export type SubscriptionOperation = (...args: any[]) => Promise<unknown>;

export function subscriptionOperations(subscriptions: SubscriptionService, payments: PlanPaymentsService): ReadonlyMap<string, SubscriptionOperation> {
  return new Map<string, SubscriptionOperation>([
    ...recordOperations,
    ["subscriptions.ownerHasLiveSubscription", (ownerId) => ownerHasLiveSubscription(ownerId)],
    ["subscriptions.liveOwners", () => liveOwners()],
    ["subscriptions.commissionTerms", (ownerId) => subscriptions.commissionTerms(String(ownerId))],
    ["subscriptions.prepareToPay", (ownerId) => subscriptions.prepareToPay(String(ownerId))],
    ["subscriptions.pendingForPayment", (ownerId, subscriptionId) => subscriptions.pendingForPayment(String(ownerId), String(subscriptionId))],
    ["subscriptions.renewable", (ownerId) => subscriptions.renewable(String(ownerId))],
    ["subscriptions.describe", (subscriptionId) => subscriptions.describe(String(subscriptionId))],
    ["subscriptions.records", (subscriptionId) => subscriptions.records(String(subscriptionId))],
    ["subscriptions.stillDue", (ref) => payments.stillDue(ref)],
    ["subscriptions.applyPayment", (ref) => payments.apply(ref)],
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
