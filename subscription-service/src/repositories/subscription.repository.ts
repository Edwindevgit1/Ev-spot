import mongoose, { type Types } from "mongoose";
import { PLAN_MODELS, type PlanModel, type SubscriptionStatus } from "../constants/subscription.constants";
import { OwnerSubscription, SubscriptionPlan, type IAppliedPayment, type IOwnerSubscription, type ISubscriptionPlan } from "../models/subscription.model";

const isId = (id: string) => mongoose.isValidObjectId(id);

export class SubscriptionRepository {
  // ---- plans
  /** Both plans, created disabled and unpriced the first time they are needed. */
  async ensurePlans(): Promise<ISubscriptionPlan[]> {
    await Promise.all(PLAN_MODELS.map((planType) => SubscriptionPlan.updateOne({ planType }, { $setOnInsert: { planType, enabled: false, version: 1 } }, { upsert: true })));
    return await SubscriptionPlan.find().sort({ planType: 1 });
  }

  async findPlan(model: PlanModel): Promise<ISubscriptionPlan | null> {
    return await SubscriptionPlan.findOne({ planType: model });
  }

  async savePlan(model: PlanModel, set: Record<string, unknown>, bumpVersion: boolean): Promise<ISubscriptionPlan | null> {
    return await SubscriptionPlan.findOneAndUpdate({ planType: model }, { $set: set, ...(bumpVersion ? { $inc: { version: 1 } } : {}) }, { returnDocument: "after" });
  }

  // ---- subscriptions
  async create(data: Partial<IOwnerSubscription>): Promise<IOwnerSubscription> {
    return await OwnerSubscription.create(data);
  }

  async findById(id: string): Promise<IOwnerSubscription | null> {
    return isId(id) ? await OwnerSubscription.findById(id) : null;
  }

  async findOwned(ownerId: string, id: string): Promise<IOwnerSubscription | null> {
    return isId(id) ? await OwnerSubscription.findOne({ _id: id, ownerId }) : null;
  }

  async findByStatus(ownerId: string | Types.ObjectId, status: SubscriptionStatus): Promise<IOwnerSubscription | null> {
    return await OwnerSubscription.findOne({ ownerId, status });
  }

  /** Only moves a subscription if it is still in the expected status, so two requests cannot both win. */
  async transition(id: Types.ObjectId | string, from: SubscriptionStatus, set: Record<string, unknown>): Promise<IOwnerSubscription | null> {
    return await OwnerSubscription.findOneAndUpdate({ _id: id, status: from }, { $set: set }, { returnDocument: "after" });
  }

  /**
   * Activates or extends a plan for a payment, noting the payment in the same update. False when the plan is not as `from`
   * says, or has already applied or refused this payment.
   */
  async applyPayment(id: Types.ObjectId, from: Record<string, unknown>, set: Record<string, unknown>, entry: IAppliedPayment): Promise<boolean> {
    const res = await OwnerSubscription.updateOne(
      { _id: id, ...from, "appliedPayments.paymentId": { $ne: entry.paymentId }, refusedPayments: { $ne: entry.paymentId } },
      { $set: set, $push: { appliedPayments: entry }, ...(set.status === "active" ? { $unset: { endedAt: 1, endedReason: 1 } } : {}) },
    );
    return res.modifiedCount === 1;
  }

  /** Notes that the plan will never take this payment. False when it already has. */
  async refusePayment(id: Types.ObjectId, paymentId: Types.ObjectId): Promise<boolean> {
    const res = await OwnerSubscription.updateOne({ _id: id, "appliedPayments.paymentId": { $ne: paymentId } }, { $addToSet: { refusedPayments: paymentId } });
    return res.matchedCount === 1;
  }

  /** Undoes an "ended" mark when the plan that was meant to replace it could not be saved. */
  async restoreActive(id: Types.ObjectId | string): Promise<void> {
    await OwnerSubscription.updateOne({ _id: id, status: "ended" }, { $set: { status: "active" }, $unset: { endedAt: 1, endedReason: 1, endedForPayment: 1 } });
  }

  /** Brings back the plan that was ended to make way for a payment the new plan then refused. Repeatable. */
  async restoreEndedFor(ownerId: Types.ObjectId, paymentId: Types.ObjectId): Promise<void> {
    try {
      await OwnerSubscription.updateOne({ ownerId, status: "ended", endedForPayment: paymentId }, { $set: { status: "active" }, $unset: { endedAt: 1, endedReason: 1, endedForPayment: 1 } });
    } catch (e) {
      // The owner has another active plan by now: that one stands.
      if ((e as { code?: number }).code !== 11000) throw e;
    }
  }

  async listByOwner(ownerId: string): Promise<IOwnerSubscription[]> {
    return await OwnerSubscription.find({ ownerId }).sort({ createdAt: -1 }).limit(100);
  }

  /** Fixed subscriptions whose paid month has ended. */
  async expireLapsedFixed(now: Date): Promise<number> {
    const res = await OwnerSubscription.updateMany(
      { planType: "fixed", status: "active", expiryDate: { $lte: now } },
      { $set: { status: "expired", renewalStatus: "lapsed", endedAt: now, endedReason: "Paid period ended" } },
    );
    return res.modifiedCount;
  }

  /** Marks fixed subscriptions inside the renewal window as due for renewal. */
  async markRenewalDue(now: Date, windowEnd: Date): Promise<void> {
    await OwnerSubscription.updateMany(
      { planType: "fixed", status: "active", cancelledAt: null, renewalStatus: "scheduled", expiryDate: { $gt: now, $lte: windowEnd } },
      { $set: { renewalStatus: "due" } },
    );
  }

  // ---- admin views
  async statusCounts(): Promise<Record<string, number>> {
    const rows = await OwnerSubscription.aggregate<{ _id: string; n: number }>([{ $group: { _id: "$status", n: { $sum: 1 } } }]);
    return Object.fromEntries(rows.map((r) => [r._id, r.n]));
  }

  /** Active plans that are not cancelled. A cancelled fixed plan still runs to its month end, but counts as cancelled. */
  async activeByModel(): Promise<Record<string, number>> {
    const rows = await OwnerSubscription.aggregate<{ _id: string; n: number }>([{ $match: { status: "active", cancelledAt: null } }, { $group: { _id: "$planType", n: { $sum: 1 } } }]);
    return Object.fromEntries(rows.map((r) => [r._id, r.n]));
  }

  /** Active fixed plans the owner cancelled: they run to the end of the paid month and do not renew. */
  async cancelledRunningCount(): Promise<number> {
    return await OwnerSubscription.countDocuments({ status: "active", cancelledAt: { $ne: null } });
  }

  /** The newest subscription of each of these owners that is active or pending, else their latest one. */
  async currentForOwners(ownerIds: Types.ObjectId[]): Promise<IOwnerSubscription[]> {
    const subs = await OwnerSubscription.find({ ownerId: { $in: ownerIds } }).sort({ createdAt: -1 });
    const rank = (s: IOwnerSubscription) => (s.status === "active" ? 0 : s.status === "pending" ? 1 : 2);
    const best = new Map<string, IOwnerSubscription>();
    for (const s of subs) {
      const key = s.ownerId.toString();
      const cur = best.get(key);
      if (!cur || rank(s) < rank(cur)) best.set(key, s);
    }
    return [...best.values()];
  }
}
