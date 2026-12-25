import { Injectable } from "@nestjs/common";
import { SubscriptionRecordsRepository } from "./infrastructure/persistence/subscription-records.repository";
import { OwnerAccessService } from "./owner-access.service";
import { PlanPaymentsService } from "./plan-payments.service";
import { SubscriptionService } from "./subscription.service";

export type SubscriptionOperation = (...args: any[]) => Promise<unknown>;

/**
 * What the other services may ask of this one: a fixed list, nothing else. The payment service asks before and after taking
 * money for a plan, for the commission an owner agreed to, and for the records its reconciliation report compares; the
 * booking service whether an owner may work; the station service which owners are live (for the map).
 */
@Injectable()
export class SubscriptionOperationsService {
  private readonly operations: ReadonlyMap<string, SubscriptionOperation>;

  constructor(
    subscriptionService: SubscriptionService,
    planPaymentsService: PlanPaymentsService,
    ownerAccessService: OwnerAccessService,
    subscriptionRecordsRepository: SubscriptionRecordsRepository,
  ) {
    this.operations = new Map<string, SubscriptionOperation>([
      ["records.subscriptions", (after, limit) => subscriptionRecordsRepository.subscriptions(after, limit)],
      ["records.count", () => subscriptionRecordsRepository.count()],
      ["subscriptions.ownerHasLiveSubscription", (ownerId) => ownerAccessService.ownerHasLiveSubscription(ownerId)],
      ["subscriptions.liveOwners", () => ownerAccessService.liveOwners()],
      ["subscriptions.commissionTerms", (ownerId) => subscriptionService.commissionTerms(String(ownerId))],
      ["subscriptions.prepareToPay", (ownerId) => subscriptionService.prepareToPay(String(ownerId))],
      ["subscriptions.pendingForPayment", (ownerId, subscriptionId) => subscriptionService.pendingForPayment(String(ownerId), String(subscriptionId))],
      ["subscriptions.renewable", (ownerId) => subscriptionService.renewable(String(ownerId))],
      ["subscriptions.describe", (subscriptionId) => subscriptionService.describe(String(subscriptionId))],
      ["subscriptions.records", (subscriptionId) => subscriptionService.records(String(subscriptionId))],
      ["subscriptions.stillDue", (ref) => planPaymentsService.stillDue(ref)],
      ["subscriptions.applyPayment", (ref) => planPaymentsService.apply(ref)],
    ]);
  }

  find(name: string): SubscriptionOperation | undefined {
    return this.operations.get(name);
  }
}

/** Records (also nested in an answer) as plain objects, with their ids and times kept as they are. */
export function plain(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(plain);
  if (value && typeof value === "object" && (Object.getPrototypeOf(value) === Object.prototype || Object.getPrototypeOf(value) === null)) {
    return Object.fromEntries(Object.entries(value).map(([k, v]) => [k, plain(v)]));
  }
  return value;
}
