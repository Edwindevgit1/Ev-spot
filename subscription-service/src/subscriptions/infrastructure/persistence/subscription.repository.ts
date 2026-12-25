import type { ObjectId } from "bson";
import type { PlanModel, SubscriptionStatus } from "../../../constants/plans";
import type { IAppliedPayment, IOwnerSubscription, ISubscriptionPlan } from "../../domain/subscription";

export type Id = ObjectId | string;

/** Which subscriptions a change may apply to, beyond its id. */
export type PlanState = { status: SubscriptionStatus; expiryDate?: Date };

export abstract class SubscriptionRepository {
  /** Both plans, created disabled and unpriced the first time they are needed. */
  abstract ensurePlans(): Promise<ISubscriptionPlan[]>;

  abstract findPlan(model: PlanModel): Promise<ISubscriptionPlan | null>;

  abstract savePlan(model: PlanModel, set: Record<string, unknown>, bumpVersion: boolean): Promise<ISubscriptionPlan | null>;

  abstract create(data: Partial<IOwnerSubscription>): Promise<IOwnerSubscription>;

  abstract findById(id: string): Promise<IOwnerSubscription | null>;

  abstract findOwned(ownerId: string, id: string): Promise<IOwnerSubscription | null>;

  abstract findByStatus(ownerId: Id, status: SubscriptionStatus): Promise<IOwnerSubscription | null>;

  /** Only moves a subscription if it is still in the expected status, so two requests cannot both win. */
  abstract transition(id: Id, from: SubscriptionStatus, set: Record<string, unknown>): Promise<IOwnerSubscription | null>;

  /**
   * Activates or extends a plan for a payment, noting the payment in the same change, with the row locked. False when the
   * plan is not as `from` says, or has already applied or refused this payment.
   */
  abstract applyPayment(id: Id, from: PlanState, set: Record<string, unknown>, entry: IAppliedPayment): Promise<boolean>;

  /** Notes that the plan will never take this payment. False when it already has. */
  abstract refusePayment(id: Id, paymentId: Id): Promise<boolean>;

  /** Undoes an "ended" mark when the plan that was meant to replace it could not be saved. */
  abstract restoreActive(id: Id): Promise<void>;

  /** Brings back the plan that was ended to make way for a payment the new plan then refused. Repeatable. */
  abstract restoreEndedFor(ownerId: Id, paymentId: Id): Promise<void>;

  abstract listByOwner(ownerId: string): Promise<IOwnerSubscription[]>;

  /** Fixed subscriptions whose paid month has ended. */
  abstract expireLapsedFixed(now: Date): Promise<number>;

  /** Marks fixed subscriptions inside the renewal window as due for renewal. */
  abstract markRenewalDue(now: Date, windowEnd: Date): Promise<void>;

  /** A subscription is live when it is active and, for a fixed plan, its paid month has not run out. */
  abstract live(now: Date, ownerId?: Id): Promise<IOwnerSubscription[]>;

  abstract statusCounts(): Promise<Record<string, number>>;

  /** Active plans that are not cancelled. A cancelled fixed plan still runs to its month end, but counts as cancelled. */
  abstract activeByModel(): Promise<Record<string, number>>;

  /** Active fixed plans the owner cancelled: they run to the end of the paid month and do not renew. */
  abstract cancelledRunningCount(): Promise<number>;

  /** The newest subscription of each of these owners that is active or pending, else their latest one. */
  abstract currentForOwners(ownerIds: Id[]): Promise<IOwnerSubscription[]>;
}
