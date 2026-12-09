import { Wallet, WalletTransaction, type IWallet, type IWalletTransaction, type WalletTxnType } from "../models/wallet.model.js";
import { Types } from "mongoose";

export class WalletRepository {
  /** The driver's wallet, created with a zero balance the first time it is needed. */
  async ensure(userId: string): Promise<IWallet> {
    return (await Wallet.findOneAndUpdate({ userId }, { $setOnInsert: { balancePaise: 0 } }, { upsert: true, returnDocument: "after", setDefaultsOnInsert: true }))!;
  }

  /** Takes the amount only when the balance covers it, in one step. Null when it does not. */
  async debit(userId: string, amountPaise: number): Promise<IWallet | null> {
    return await Wallet.findOneAndUpdate({ userId, balancePaise: { $gte: amountPaise } }, { $inc: { balancePaise: -amountPaise } }, { returnDocument: "after" });
  }

  async credit(userId: string, amountPaise: number): Promise<IWallet> {
    return (await Wallet.findOneAndUpdate({ userId }, { $inc: { balancePaise: amountPaise } }, { upsert: true, returnDocument: "after", setDefaultsOnInsert: true }))!;
  }

  async record(data: {
    userId: string | Types.ObjectId;
    type: WalletTxnType;
    direction: "credit" | "debit";
    amountPaise: number;
    balanceAfterPaise: number;
    note: string;
    bookingId?: Types.ObjectId;
  }): Promise<string> {
    const created = await WalletTransaction.create(data);
    return created._id.toString();
  }

  async listTransactions(userId: string, limit = 50): Promise<IWalletTransaction[]> {
    return await WalletTransaction.find({ userId }).sort({ createdAt: -1 }).limit(limit);
  }

  /** The balance without creating a wallet. Zero when the driver has never had one. */
  async balanceOf(userId: string): Promise<number> {
    const wallet = await Wallet.findOne({ userId }, { balancePaise: 1 });
    return wallet?.balancePaise ?? 0;
  }

  async listRefunds(userId: string, limit = 50): Promise<IWalletTransaction[]> {
    return await WalletTransaction.find({ userId, type: "refund" }).sort({ createdAt: -1 }).limit(limit);
  }

  /** Lifetime totals over every transaction (not just the latest page), in paise, by kind. */
  async totalsByType(userId: string): Promise<Record<WalletTxnType, number>> {
    const rows = await WalletTransaction.aggregate<{ _id: WalletTxnType; total: number }>([
      { $match: { userId: new Types.ObjectId(userId) } },
      { $group: { _id: "$type", total: { $sum: "$amountPaise" } } },
    ]);
    const totals: Record<WalletTxnType, number> = { topup: 0, booking: 0, refund: 0, earning: 0, subscription: 0 };
    for (const r of rows) totals[r._id] = r.total;
    return totals;
  }
}
