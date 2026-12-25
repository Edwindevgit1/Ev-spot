import { Injectable } from "@nestjs/common";
import { InjectModel } from "@nestjs/mongoose";
import { isValidObjectId, type Model, Types } from "mongoose";
import type { CommissionTransaction } from "../../../../domain/commission-transaction";
import type { CaptureReviewReason, GatewayCaptureReview } from "../../../../domain/gateway-capture-review";
import type { PaymentMode } from "../../../../domain/payment-mode";
import type { RevenueEntry } from "../../../../domain/revenue-entry";
import { type SubscriptionPayment, WALLET_PROVIDER } from "../../../../domain/subscription-payment";
import type { PaymentRepository } from "../../payment.repository";
import { CommissionTransactionSchemaClass } from "../entities/commission-transaction.schema";
import { GatewayCaptureReviewSchemaClass } from "../entities/gateway-capture-review.schema";
import { GatewayPaymentClaimSchemaClass } from "../entities/gateway-payment-claim.schema";
import { RevenueEntrySchemaClass } from "../entities/revenue-entry.schema";
import { SubscriptionPaymentSchemaClass } from "../entities/subscription-payment.schema";
import { PaymentMapper } from "../mappers/payment.mapper";

const found = <Raw, Domain>(raw: Raw | null, toDomain: (raw: Raw) => Domain): Domain | null => (raw ? toDomain(raw) : null);

@Injectable()
export class PaymentDocumentRepository implements PaymentRepository {
  constructor(
    @InjectModel(SubscriptionPaymentSchemaClass.name) private readonly subscriptionPaymentModel: Model<SubscriptionPaymentSchemaClass>,
    @InjectModel(RevenueEntrySchemaClass.name) private readonly revenueEntryModel: Model<RevenueEntrySchemaClass>,
    @InjectModel(CommissionTransactionSchemaClass.name) private readonly commissionTransactionModel: Model<CommissionTransactionSchemaClass>,
    @InjectModel(GatewayCaptureReviewSchemaClass.name) private readonly gatewayCaptureReviewModel: Model<GatewayCaptureReviewSchemaClass>,
    @InjectModel(GatewayPaymentClaimSchemaClass.name) private readonly gatewayPaymentClaimModel: Model<GatewayPaymentClaimSchemaClass>,
  ) {}

  async createPayment(data: Partial<SubscriptionPayment>): Promise<SubscriptionPayment> {
    return PaymentMapper.toPayment(await this.subscriptionPaymentModel.create(data));
  }

  async findPayment(id: string): Promise<SubscriptionPayment | null> {
    return isValidObjectId(id) ? found(await this.subscriptionPaymentModel.findById(id), PaymentMapper.toPayment) : null;
  }

  async findPaymentByProviderId(providerPaymentId: string): Promise<SubscriptionPayment | null> {
    return found(await this.subscriptionPaymentModel.findOne({ providerPaymentId }), PaymentMapper.toPayment);
  }

  async findPaymentByOrder(orderId: string): Promise<SubscriptionPayment | null> {
    return found(await this.subscriptionPaymentModel.findOne({ providerOrderId: orderId }), PaymentMapper.toPayment);
  }

  async openPaymentFor(subscriptionId: Types.ObjectId | string, period?: string): Promise<SubscriptionPayment | null> {
    return found(await this.subscriptionPaymentModel.findOne({ subscriptionId, status: "created", capturedAt: null, ...(period ? { period } : {}) }).sort({ createdAt: -1 }), PaymentMapper.toPayment);
  }

  async capturePayment(id: Types.ObjectId, providerPaymentId: string): Promise<SubscriptionPayment | null> {
    return found(
      await this.subscriptionPaymentModel.findOneAndUpdate(
        { _id: id, capturedAt: null, status: { $ne: "paid" } },
        { $set: { providerPaymentId, capturedAt: new Date(), status: "created" }, $unset: { failureReason: 1 } },
        { returnDocument: "after" },
      ),
      PaymentMapper.toPayment,
    );
  }

  async noteCapture(review: Partial<GatewayCaptureReview> & { orderId: string; providerPaymentId: string; reason: CaptureReviewReason }): Promise<void> {
    const { orderId, providerPaymentId, reason, ...rest } = review;
    try {
      await this.gatewayCaptureReviewModel.updateOne({ orderId, providerPaymentId, reason }, { $setOnInsert: rest }, { upsert: true });
    } catch (e) {
      // Another report of the same capture saved it first.
      if ((e as { code?: number }).code !== 11000) throw e;
    }
  }

  async claimGatewayPayment(providerPaymentId: string, paymentId: Types.ObjectId): Promise<boolean> {
    // Records captured before claims were kept hold their id themselves.
    if (await this.subscriptionPaymentModel.exists({ providerPaymentId, _id: { $ne: paymentId } })) return false;
    try {
      await this.gatewayPaymentClaimModel.create({ providerPaymentId, paymentId });
      return true;
    } catch (e) {
      if ((e as { code?: number }).code !== 11000) throw e;
      return !!(await this.gatewayPaymentClaimModel.exists({ providerPaymentId, paymentId }));
    }
  }

  async addExtraCapture(id: Types.ObjectId, providerPaymentId: string): Promise<void> {
    await this.subscriptionPaymentModel.updateOne(
      { _id: id, providerPaymentId: { $ne: providerPaymentId }, "extraCaptures.providerPaymentId": { $ne: providerPaymentId } },
      { $push: { extraCaptures: { providerPaymentId, capturedAt: new Date() } } },
    );
  }

  async markExtraReturned(id: Types.ObjectId, providerPaymentId: string): Promise<void> {
    await this.subscriptionPaymentModel.updateOne({ _id: id, extraCaptures: { $elemMatch: { providerPaymentId, returnedAt: null } } }, { $set: { "extraCaptures.$.returnedAt": new Date() } });
  }

  async failUncaptured(id: Types.ObjectId, reason: string): Promise<SubscriptionPayment | null> {
    return found(
      await this.subscriptionPaymentModel.findOneAndUpdate({ _id: id, status: "created", capturedAt: null }, { $set: { status: "failed", failureReason: reason } }, { returnDocument: "after" }),
      PaymentMapper.toPayment,
    );
  }

  async paidSince(subscriptionId: Types.ObjectId, since: Date, except: Types.ObjectId): Promise<boolean> {
    return !!(await this.subscriptionPaymentModel.exists({ _id: { $ne: except }, subscriptionId, status: "paid", paidAt: { $gte: since } }));
  }

  async settlePayment(id: Types.ObjectId | string, set: Record<string, unknown>): Promise<SubscriptionPayment | null> {
    return found(await this.subscriptionPaymentModel.findOneAndUpdate({ _id: id, status: "created" }, { $set: set }, { returnDocument: "after" }), PaymentMapper.toPayment);
  }

  async walletAttempts(subscriptionId: Types.ObjectId, prefix: string): Promise<SubscriptionPayment[]> {
    const all = await this.subscriptionPaymentModel.find({ subscriptionId, provider: WALLET_PROVIDER }).sort({ createdAt: 1, _id: 1 });
    return all.filter((p) => p.providerOrderId.startsWith(prefix)).map(PaymentMapper.toPayment);
  }

  async openPayments(subscriptionId: Types.ObjectId | string): Promise<SubscriptionPayment[]> {
    return (await this.subscriptionPaymentModel.find({ subscriptionId, status: "created" })).map(PaymentMapper.toPayment);
  }

  async unfinishedPayments(filter: { ownerId?: string; before?: Date }, limit = 50): Promise<SubscriptionPayment[]> {
    return (
      await this.subscriptionPaymentModel
        .find({
          $or: [
            { status: "created", provider: WALLET_PROVIDER, providerOrderId: /^wallet:/ },
            { status: "created", capturedAt: { $ne: null } },
            { mode: "simulated", extraCaptures: { $elemMatch: { returnedAt: null } } },
          ],
          ...(filter.ownerId ? { ownerId: filter.ownerId } : {}),
          ...(filter.before ? { updatedAt: { $lte: filter.before } } : {}),
        })
        .sort({ recoveryTriedAt: 1, updatedAt: 1 })
        .limit(limit)
    ).map(PaymentMapper.toPayment);
  }

  async markRecoveryTried(id: Types.ObjectId, at: Date): Promise<void> {
    await this.subscriptionPaymentModel.updateOne({ _id: id }, { $set: { recoveryTriedAt: at } }, { timestamps: false });
  }

  async listPayments(filter: { ownerId?: string }, limit = 200): Promise<SubscriptionPayment[]> {
    return (
      await this.subscriptionPaymentModel
        .find(filter.ownerId ? { ownerId: filter.ownerId } : {})
        .sort({ createdAt: -1 })
        .limit(limit)
    ).map(PaymentMapper.toPayment);
  }

  async paidWithoutRevenue(limit = 100): Promise<{ totalPaise: number; count: number; payments: SubscriptionPayment[] }> {
    const [row] = await this.subscriptionPaymentModel.aggregate<{ totals: { total: number; n: number }[]; latest: SubscriptionPaymentSchemaClass[] }>([
      { $match: { status: "paid" } },
      { $lookup: { from: this.revenueEntryModel.collection.name, localField: "_id", foreignField: "paymentId", as: "lines" } },
      { $match: { lines: { $size: 0 } } },
      { $facet: { totals: [{ $group: { _id: null, total: { $sum: "$amountPaise" }, n: { $sum: 1 } } }], latest: [{ $sort: { paidAt: -1 } }, { $limit: limit }] } },
    ]);
    return { totalPaise: row?.totals[0]?.total ?? 0, count: row?.totals[0]?.n ?? 0, payments: (row?.latest ?? []).map(PaymentMapper.toPayment) };
  }

  async createCommission(data: Partial<CommissionTransaction>): Promise<CommissionTransaction | null> {
    try {
      return PaymentMapper.toCommission(await this.commissionTransactionModel.create(data));
    } catch (e) {
      if ((e as { code?: number }).code === 11000) return null;
      throw e;
    }
  }

  async findCommissionByBooking(bookingId: Types.ObjectId | string): Promise<CommissionTransaction | null> {
    return found(await this.commissionTransactionModel.findOne({ bookingId }), PaymentMapper.toCommission);
  }

  async updateCommission(id: Types.ObjectId | string, expectedRefundedPaise: number | null, set: Record<string, unknown>, push?: Record<string, unknown>): Promise<CommissionTransaction | null> {
    return found(
      await this.commissionTransactionModel.findOneAndUpdate(
        { _id: id, ...(expectedRefundedPaise === null ? {} : { refundedPaise: expectedRefundedPaise }) },
        { $set: set, ...(push ? { $push: push } : {}) },
        { returnDocument: "after" },
      ),
      PaymentMapper.toCommission,
    );
  }

  async listCommissions(filter: { ownerId?: string }, limit = 200): Promise<CommissionTransaction[]> {
    return (
      await this.commissionTransactionModel
        .find(filter.ownerId ? { ownerId: filter.ownerId } : {})
        .sort({ createdAt: -1 })
        .limit(limit)
    ).map(PaymentMapper.toCommission);
  }

  async commissionTotals(ownerId?: string): Promise<{ grossPaise: number; commissionPaise: number; ownerNetPaise: number; count: number }> {
    const match = ownerId ? { ownerId: new Types.ObjectId(ownerId) } : {};
    const [row] = await this.commissionTransactionModel.aggregate<{ gross: number; commission: number; net: number; count: number }>([
      { $match: match },
      { $group: { _id: null, gross: { $sum: { $subtract: ["$grossPaise", "$refundedPaise"] } }, commission: { $sum: "$commissionPaise" }, net: { $sum: "$ownerNetPaise" }, count: { $sum: 1 } } },
    ]);
    return { grossPaise: row?.gross ?? 0, commissionPaise: row?.commission ?? 0, ownerNetPaise: row?.net ?? 0, count: row?.count ?? 0 };
  }

  async commissionTotalsByMode(): Promise<Record<PaymentMode | "unclassified", { grossPaise: number; commissionPaise: number; count: number }>> {
    const rows = await this.commissionTransactionModel.aggregate<{ _id: PaymentMode | null; gross: number; commission: number; count: number }>([
      { $group: { _id: { $ifNull: ["$mode", null] }, gross: { $sum: { $subtract: ["$grossPaise", "$refundedPaise"] } }, commission: { $sum: "$commissionPaise" }, count: { $sum: 1 } } },
    ]);
    const of = (mode: PaymentMode | null) => {
      const row = rows.find((x) => x._id === mode);
      return { grossPaise: row?.gross ?? 0, commissionPaise: row?.commission ?? 0, count: row?.count ?? 0 };
    };
    return { live: of("live"), simulated: of("simulated"), unclassified: of(null) };
  }

  async creditRevenue(data: Pick<RevenueEntry, "paymentId" | "ownerId" | "subscriptionId" | "kind" | "planType" | "amountPaise" | "mode">): Promise<boolean> {
    try {
      await this.revenueEntryModel.create(data);
      return true;
    } catch (e) {
      if ((e as { code?: number }).code === 11000) return false;
      throw e;
    }
  }

  async revenueTotals(): Promise<Record<PaymentMode | "unclassified", { totalPaise: number; count: number }>> {
    const rows = await this.revenueEntryModel.aggregate<{ _id: PaymentMode | null; total: number; n: number }>([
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

  async listRevenueEntries(limit = 100): Promise<RevenueEntry[]> {
    return (await this.revenueEntryModel.find().sort({ createdAt: -1 }).limit(limit)).map(PaymentMapper.toRevenueEntry);
  }
}
