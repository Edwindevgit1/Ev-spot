import type { Types } from "mongoose";
import type { PaymentMode } from "../constants/payment.constants";
import { type IWalletTopUp, WalletTopUp } from "../models/walletTopUp.model";

export class TopUpRepository {
  async create(data: Pick<IWalletTopUp, "amountPaise" | "currency" | "orderId" | "mode"> & { _id: Types.ObjectId; userId: string; checkAt: Date }): Promise<IWalletTopUp> {
    return await WalletTopUp.create(data);
  }

  async find(id: string): Promise<IWalletTopUp | null> {
    return await WalletTopUp.findById(id);
  }

  async findByOrder(orderId: string): Promise<IWalletTopUp | null> {
    return await WalletTopUp.findOne({ orderId });
  }

  /** Saves which payment took the money. Null when the order already has another payment, or the payment another order. */
  async capture(id: Types.ObjectId, providerPaymentId: string, checkAt: Date): Promise<IWalletTopUp | null> {
    try {
      const saved = await WalletTopUp.findOneAndUpdate(
        { _id: id, status: { $in: ["created", "abandoned"] } },
        { $set: { status: "captured", providerPaymentId, capturedAt: new Date(), checkAt } },
        { returnDocument: "after" },
      );
      return saved ?? (await WalletTopUp.findOne({ _id: id, providerPaymentId }));
    } catch (e) {
      if ((e as { code?: number }).code !== 11000) throw e;
      return null;
    }
  }

  /** True for the one call that found the money not yet marked as credited. */
  async credited(id: Types.ObjectId): Promise<boolean> {
    const { modifiedCount } = await WalletTopUp.updateOne({ _id: id, status: "captured" }, { $set: { status: "credited", creditedAt: new Date() }, $unset: { checkAt: 1 } });
    return modifiedCount === 1;
  }

  /**
   * What the sweep has to look at: money that was taken, whatever the keys are now, and the unpaid orders that these keys can
   * ask about.
   */
  async due(mode: PaymentMode | undefined, now: Date, limit: number): Promise<IWalletTopUp[]> {
    return await WalletTopUp.find({ checkAt: { $lte: now }, $or: [{ status: "captured" }, ...(mode ? [{ mode }] : [])] })
      .sort({ checkAt: 1 })
      .limit(limit);
  }

  /** Nobody has paid it yet: look again at `next`, or, without one, no more. */
  async notPaid(id: Types.ObjectId, next: Date | undefined): Promise<void> {
    await WalletTopUp.updateOne({ _id: id, status: "created" }, { $inc: { checks: 1 }, ...(next ? { $set: { checkAt: next } } : { $set: { status: "abandoned" }, $unset: { checkAt: 1 } }) });
  }

  async postpone(id: Types.ObjectId, next: Date): Promise<void> {
    await WalletTopUp.updateOne({ _id: id, checkAt: { $exists: true } }, { $set: { checkAt: next } });
  }
}
