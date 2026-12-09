import mongoose, { type Types } from "mongoose";
import { RevenueEntry, type IRevenueEntry } from "../models/subscription.model.js";
import { User, type IUser } from "../../auth/models/user/user.model.js";
import {
  CommissionTransaction,
  OwnerSubscription,
  PLAN_MODELS,
  SubscriptionPayment,
  SubscriptionPlan,
  type ICommissionTransaction,
  type IOwnerSubscription,
  type ISubscriptionPayment,
  type ISubscriptionPlan,
  type PlanModel,
  type SubscriptionStatus,
} from "../models/subscription.model.js";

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

  /** Undoes an "ended" mark when the plan that was meant to replace it could not be saved. */
  async restoreActive(id: Types.ObjectId | string): Promise<void> {
    await OwnerSubscription.updateOne({ _id: id, status: "ended" }, { $set: { status: "active" }, $unset: { endedAt: 1, endedReason: 1 } });
  }

  async reactivateExpired(id: Types.ObjectId | string, set: Record<string, unknown>): Promise<IOwnerSubscription | null> {
    return await OwnerSubscription.findOneAndUpdate({ _id: id, status: "expired" }, { $set: { status: "active", ...set }, $unset: { endedAt: 1, endedReason: 1 } }, { returnDocument: "after" });
  }

  async update(id: Types.ObjectId | string, set: Record<string, unknown>): Promise<IOwnerSubscription | null> {
    return await OwnerSubscription.findByIdAndUpdate(id, { $set: set }, { returnDocument: "after" });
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

  // ---- payments
  async createPayment(data: Partial<ISubscriptionPayment>): Promise<ISubscriptionPayment> {
    return await SubscriptionPayment.create(data);
  }

  async findPayment(id: string): Promise<ISubscriptionPayment | null> {
    return isId(id) ? await SubscriptionPayment.findById(id) : null;
  }

  async findPaymentByOrder(orderId: string): Promise<ISubscriptionPayment | null> {
    return await SubscriptionPayment.findOne({ providerOrderId: orderId });
  }

  async openPaymentFor(subscriptionId: Types.ObjectId | string): Promise<ISubscriptionPayment | null> {
    return await SubscriptionPayment.findOne({ subscriptionId, status: "created" }).sort({ createdAt: -1 });
  }

  /** created -> paid or failed, once. Null when the payment was already settled. */
  async settlePayment(id: Types.ObjectId | string, set: Record<string, unknown>): Promise<ISubscriptionPayment | null> {
    return await SubscriptionPayment.findOneAndUpdate({ _id: id, status: "created" }, { $set: set }, { returnDocument: "after" });
  }

  async listPayments(filter: { ownerId?: string }, limit = 200): Promise<ISubscriptionPayment[]> {
    return await SubscriptionPayment.find(filter.ownerId ? { ownerId: filter.ownerId } : {})
      .sort({ createdAt: -1 })
      .limit(limit);
  }

  async paidTotals(): Promise<{ totalPaise: number; count: number }> {
    const [row] = await SubscriptionPayment.aggregate<{ total: number; count: number }>([
      { $match: { status: "paid" } },
      { $group: { _id: null, total: { $sum: "$amountPaise" }, count: { $sum: 1 } } },
    ]);
    return { totalPaise: row?.total ?? 0, count: row?.count ?? 0 };
  }

  // ---- commissions
  /** Null when this booking already has a commission record. */
  async createCommission(data: Partial<ICommissionTransaction>): Promise<ICommissionTransaction | null> {
    try {
      return await CommissionTransaction.create(data);
    } catch (e) {
      if ((e as { code?: number }).code === 11000) return null;
      throw e;
    }
  }

  async findCommissionByBooking(bookingId: Types.ObjectId | string): Promise<ICommissionTransaction | null> {
    return await CommissionTransaction.findOne({ bookingId });
  }

  /** Applies the change only if the refunded total is still what the caller read, so two refunds cannot overwrite each other. */
  async updateCommission(id: Types.ObjectId | string, expectedRefundedPaise: number | null, set: Record<string, unknown>, push?: Record<string, unknown>): Promise<ICommissionTransaction | null> {
    return await CommissionTransaction.findOneAndUpdate(
      { _id: id, ...(expectedRefundedPaise === null ? {} : { refundedPaise: expectedRefundedPaise }) },
      { $set: set, ...(push ? { $push: push } : {}) },
      { returnDocument: "after" },
    );
  }

  async listCommissions(filter: { ownerId?: string }, limit = 200): Promise<ICommissionTransaction[]> {
    return await CommissionTransaction.find(filter.ownerId ? { ownerId: filter.ownerId } : {})
      .sort({ createdAt: -1 })
      .limit(limit);
  }

  async commissionTotals(ownerId?: string): Promise<{ grossPaise: number; commissionPaise: number; ownerNetPaise: number; count: number }> {
    const match = ownerId ? { ownerId: new mongoose.Types.ObjectId(ownerId) } : {};
    const [row] = await CommissionTransaction.aggregate<{ gross: number; commission: number; net: number; count: number }>([
      { $match: match },
      { $group: { _id: null, gross: { $sum: { $subtract: ["$grossPaise", "$refundedPaise"] } }, commission: { $sum: "$commissionPaise" }, net: { $sum: "$ownerNetPaise" }, count: { $sum: 1 } } },
    ]);
    return { grossPaise: row?.gross ?? 0, commissionPaise: row?.commission ?? 0, ownerNetPaise: row?.net ?? 0, count: row?.count ?? 0 };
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

  /** Records one payment's revenue. Returns false when this payment was already counted. */
  async creditRevenue(data: Pick<IRevenueEntry, "paymentId" | "ownerId" | "subscriptionId" | "kind" | "planType" | "amountPaise">): Promise<boolean> {
    try {
      await RevenueEntry.create(data);
      return true;
    } catch (e) {
      if ((e as { code?: number }).code === 11000) return false;
      throw e;
    }
  }

  async revenueTotals(): Promise<{ totalPaise: number; count: number }> {
    const [row] = await RevenueEntry.aggregate<{ total: number; n: number }>([{ $group: { _id: null, total: { $sum: "$amountPaise" }, n: { $sum: 1 } } }]);
    return { totalPaise: row?.total ?? 0, count: row?.n ?? 0 };
  }

  async listRevenueEntries(limit = 100): Promise<IRevenueEntry[]> {
    return await RevenueEntry.find().sort({ createdAt: -1 }).limit(limit);
  }

  async listOwners(): Promise<IUser[]> {
    return await User.find({ role: "owner" }).sort({ createdAt: -1 }).limit(500);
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

  async userNames(ids: Types.ObjectId[]): Promise<Map<string, { name: string; email: string }>> {
    const users = await User.find({ _id: { $in: ids } }, { name: 1, email: 1 });
    return new Map(users.map((u) => [u._id.toString(), { name: u.name, email: u.email }]));
  }
}
