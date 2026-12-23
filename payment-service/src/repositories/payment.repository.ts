import mongoose, { type Types } from "mongoose";
import { type CaptureReviewReason, type PaymentMode, WALLET_PROVIDER } from "../constants/payment.constants";
import {
  CommissionTransaction,
  GatewayCaptureReview,
  GatewayPaymentClaim,
  RevenueEntry,
  SubscriptionPayment,
  type ICommissionTransaction,
  type IGatewayCaptureReview,
  type IRevenueEntry,
  type ISubscriptionPayment,
} from "../models/payment.model";

const isId = (id: string) => mongoose.isValidObjectId(id);

/** Plan payments, the revenue they make and the platform's commissions. */
export class PaymentRepository {
  // ---- payments
  async createPayment(data: Partial<ISubscriptionPayment>): Promise<ISubscriptionPayment> {
    return await SubscriptionPayment.create(data);
  }

  async findPayment(id: string): Promise<ISubscriptionPayment | null> {
    return isId(id) ? await SubscriptionPayment.findById(id) : null;
  }

  async findPaymentByProviderId(providerPaymentId: string): Promise<ISubscriptionPayment | null> {
    return await SubscriptionPayment.findOne({ providerPaymentId });
  }

  async findPaymentByOrder(orderId: string): Promise<ISubscriptionPayment | null> {
    return await SubscriptionPayment.findOne({ providerOrderId: orderId });
  }

  /** The order still waiting for a capture. With `period`, only one opened for that month. */
  async openPaymentFor(subscriptionId: Types.ObjectId | string, period?: string): Promise<ISubscriptionPayment | null> {
    return await SubscriptionPayment.findOne({ subscriptionId, status: "created", capturedAt: null, ...(period ? { period } : {}) }).sort({ createdAt: -1 });
  }

  /**
   * Saves a gateway capture on its record, once, before anything is done about it. A record that had failed is opened again:
   * the money was taken after all. Null when the record already has a capture, or is paid.
   */
  async capturePayment(id: Types.ObjectId, providerPaymentId: string): Promise<ISubscriptionPayment | null> {
    return await SubscriptionPayment.findOneAndUpdate(
      { _id: id, capturedAt: null, status: { $ne: "paid" } },
      { $set: { providerPaymentId, capturedAt: new Date(), status: "created" }, $unset: { failureReason: 1 } },
      { returnDocument: "after" },
    );
  }

  /** Keeps a capture that cannot be acted on. Once per order, gateway payment and reason. */
  async noteCapture(review: Partial<IGatewayCaptureReview> & { orderId: string; providerPaymentId: string; reason: CaptureReviewReason }): Promise<void> {
    const { orderId, providerPaymentId, reason, ...rest } = review;
    try {
      await GatewayCaptureReview.updateOne({ orderId, providerPaymentId, reason }, { $setOnInsert: rest }, { upsert: true });
    } catch (e) {
      // Another report of the same capture saved it first.
      if ((e as { code?: number }).code !== 11000) throw e;
    }
  }

  /** Ties a gateway payment id to one record, for good. False when another record has it. */
  async claimGatewayPayment(providerPaymentId: string, paymentId: Types.ObjectId): Promise<boolean> {
    // Records captured before claims were kept hold their id themselves.
    if (await SubscriptionPayment.exists({ providerPaymentId, _id: { $ne: paymentId } })) return false;
    try {
      await GatewayPaymentClaim.create({ providerPaymentId, paymentId });
      return true;
    } catch (e) {
      if ((e as { code?: number }).code !== 11000) throw e;
      return !!(await GatewayPaymentClaim.exists({ providerPaymentId, paymentId }));
    }
  }

  /** A further capture on a record that already has one. Noted once. */
  async addExtraCapture(id: Types.ObjectId, providerPaymentId: string): Promise<void> {
    await SubscriptionPayment.updateOne(
      { _id: id, providerPaymentId: { $ne: providerPaymentId }, "extraCaptures.providerPaymentId": { $ne: providerPaymentId } },
      { $push: { extraCaptures: { providerPaymentId, capturedAt: new Date() } } },
    );
  }

  async markExtraReturned(id: Types.ObjectId, providerPaymentId: string): Promise<void> {
    await SubscriptionPayment.updateOne({ _id: id, extraCaptures: { $elemMatch: { providerPaymentId, returnedAt: null } } }, { $set: { "extraCaptures.$.returnedAt": new Date() } });
  }

  /** Gives up an order nothing was captured on. A record with a capture is only closed by applying or returning it. */
  async failUncaptured(id: Types.ObjectId, reason: string): Promise<ISubscriptionPayment | null> {
    return await SubscriptionPayment.findOneAndUpdate({ _id: id, status: "created", capturedAt: null }, { $set: { status: "failed", failureReason: reason } }, { returnDocument: "after" });
  }

  /** Whether another payment bought time on this plan after `since`. For gateway orders opened before orders named their month. */
  async paidSince(subscriptionId: Types.ObjectId, since: Date, except: Types.ObjectId): Promise<boolean> {
    return !!(await SubscriptionPayment.exists({ _id: { $ne: except }, subscriptionId, status: "paid", paidAt: { $gte: since } }));
  }

  /** created -> paid or failed, once. Null when the payment was already settled. */
  async settlePayment(id: Types.ObjectId | string, set: Record<string, unknown>): Promise<ISubscriptionPayment | null> {
    return await SubscriptionPayment.findOneAndUpdate({ _id: id, status: "created" }, { $set: set }, { returnDocument: "after" });
  }

  /** The attempts made under one wallet reference, oldest first. */
  async walletAttempts(subscriptionId: Types.ObjectId, prefix: string): Promise<ISubscriptionPayment[]> {
    const all = await SubscriptionPayment.find({ subscriptionId, provider: WALLET_PROVIDER }).sort({ createdAt: 1, _id: 1 });
    return all.filter((p) => p.providerOrderId.startsWith(prefix));
  }

  /** Every open payment of a plan. */
  async openPayments(subscriptionId: Types.ObjectId | string): Promise<ISubscriptionPayment[]> {
    return await SubscriptionPayment.find({ subscriptionId, status: "created" });
  }

  /**
   * Payments with something left to do: wallet payments not finished, captures neither applied nor returned, and simulated
   * extra captures not yet returned. Those the sweep has not tried come first, then the longest since a try. `before` leaves
   * out any changed since then. Wallet ones made before references had this form are left alone.
   */
  async unfinishedPayments(filter: { ownerId?: string; before?: Date }, limit = 50): Promise<ISubscriptionPayment[]> {
    return await SubscriptionPayment.find({
      $or: [
        { status: "created", provider: WALLET_PROVIDER, providerOrderId: /^wallet:/ },
        { status: "created", capturedAt: { $ne: null } },
        { mode: "simulated", extraCaptures: { $elemMatch: { returnedAt: null } } },
      ],
      ...(filter.ownerId ? { ownerId: filter.ownerId } : {}),
      ...(filter.before ? { updatedAt: { $lte: filter.before } } : {}),
    })
      .sort({ recoveryTriedAt: 1, updatedAt: 1 })
      .limit(limit);
  }

  /** Notes a try by the sweep. `updatedAt` stays, so that the payment does not look newer than it is. */
  async markRecoveryTried(id: Types.ObjectId, at: Date): Promise<void> {
    await SubscriptionPayment.updateOne({ _id: id }, { $set: { recoveryTriedAt: at } }, { timestamps: false });
  }

  async listPayments(filter: { ownerId?: string }, limit = 200): Promise<ISubscriptionPayment[]> {
    return await SubscriptionPayment.find(filter.ownerId ? { ownerId: filter.ownerId } : {})
      .sort({ createdAt: -1 })
      .limit(limit);
  }

  /** Paid payments with no revenue line: how much, and the latest of them. */
  async paidWithoutRevenue(limit = 100): Promise<{ totalPaise: number; count: number; payments: ISubscriptionPayment[] }> {
    const [row] = await SubscriptionPayment.aggregate<{ totals: { total: number; n: number }[]; latest: ISubscriptionPayment[] }>([
      { $match: { status: "paid" } },
      { $lookup: { from: RevenueEntry.collection.name, localField: "_id", foreignField: "paymentId", as: "lines" } },
      { $match: { lines: { $size: 0 } } },
      { $facet: { totals: [{ $group: { _id: null, total: { $sum: "$amountPaise" }, n: { $sum: 1 } } }], latest: [{ $sort: { paidAt: -1 } }, { $limit: limit }] } },
    ]);
    return { totalPaise: row?.totals[0]?.total ?? 0, count: row?.totals[0]?.n ?? 0, payments: row?.latest ?? [] };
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

  /** The commissions added up by mode, as revenueTotals does: a record without one is unclassified, never live. */
  async commissionTotalsByMode(): Promise<Record<PaymentMode | "unclassified", { grossPaise: number; commissionPaise: number; count: number }>> {
    const rows = await CommissionTransaction.aggregate<{ _id: PaymentMode | null; gross: number; commission: number; count: number }>([
      { $group: { _id: { $ifNull: ["$mode", null] }, gross: { $sum: { $subtract: ["$grossPaise", "$refundedPaise"] } }, commission: { $sum: "$commissionPaise" }, count: { $sum: 1 } } },
    ]);
    const of = (mode: PaymentMode | null) => {
      const row = rows.find((x) => x._id === mode);
      return { grossPaise: row?.gross ?? 0, commissionPaise: row?.commission ?? 0, count: row?.count ?? 0 };
    };
    return { live: of("live"), simulated: of("simulated"), unclassified: of(null) };
  }

  /** Records one payment's revenue. Returns false when this payment was already counted. */
  async creditRevenue(data: Pick<IRevenueEntry, "paymentId" | "ownerId" | "subscriptionId" | "kind" | "planType" | "amountPaise" | "mode">): Promise<boolean> {
    try {
      await RevenueEntry.create(data);
      return true;
    } catch (e) {
      if ((e as { code?: number }).code === 11000) return false;
      throw e;
    }
  }

  /** The revenue lines added up by mode. A line without one is unclassified, never live. */
  async revenueTotals(): Promise<Record<PaymentMode | "unclassified", { totalPaise: number; count: number }>> {
    const rows = await RevenueEntry.aggregate<{ _id: PaymentMode | null; total: number; n: number }>([
      { $group: { _id: { $ifNull: ["$mode", null] }, total: { $sum: "$amountPaise" }, n: { $sum: 1 } } },
    ]);
    const totals = { live: { totalPaise: 0, count: 0 }, simulated: { totalPaise: 0, count: 0 }, unclassified: { totalPaise: 0, count: 0 } };
    for (const r of rows) {
      const bucket = totals[r._id === "live" || r._id === "simulated" ? r._id : "unclassified"];
      bucket.totalPaise += r.total;
      bucket.count += r.n;
    }
    return totals;
  }

  async listRevenueEntries(limit = 100): Promise<IRevenueEntry[]> {
    return await RevenueEntry.find().sort({ createdAt: -1 }).limit(limit);
  }
}
