import { Injectable } from "@nestjs/common";
import { InjectModel } from "@nestjs/mongoose";
import type { Model, Types } from "mongoose";
import type { PaymentMode } from "../../../../../payments/domain/payment-mode";
import type { WalletTopUp } from "../../../../domain/wallet-top-up";
import type { WalletTopUpRepository } from "../../wallet-top-up.repository";
import { WalletTopUpSchemaClass } from "../entities/wallet-top-up.schema";
import { WalletTopUpMapper } from "../mappers/wallet-top-up.mapper";

const found = (topUp: WalletTopUpSchemaClass | null): WalletTopUp | null => (topUp ? WalletTopUpMapper.toDomain(topUp) : null);

@Injectable()
export class WalletTopUpDocumentRepository implements WalletTopUpRepository {
  constructor(@InjectModel(WalletTopUpSchemaClass.name) private readonly walletTopUpModel: Model<WalletTopUpSchemaClass>) {}

  async create(data: Pick<WalletTopUp, "amountPaise" | "currency" | "orderId" | "mode"> & { _id: Types.ObjectId; userId: string; checkAt: Date }): Promise<WalletTopUp> {
    return WalletTopUpMapper.toDomain(await this.walletTopUpModel.create(data));
  }

  async find(id: string): Promise<WalletTopUp | null> {
    return found(await this.walletTopUpModel.findById(id));
  }

  async findByOrder(orderId: string): Promise<WalletTopUp | null> {
    return found(await this.walletTopUpModel.findOne({ orderId }));
  }

  async capture(id: Types.ObjectId, providerPaymentId: string, checkAt: Date): Promise<WalletTopUp | null> {
    try {
      const saved = await this.walletTopUpModel.findOneAndUpdate(
        { _id: id, status: { $in: ["created", "abandoned"] } },
        { $set: { status: "captured", providerPaymentId, capturedAt: new Date(), checkAt } },
        { returnDocument: "after" },
      );
      return found(saved ?? (await this.walletTopUpModel.findOne({ _id: id, providerPaymentId })));
    } catch (e) {
      if ((e as { code?: number }).code !== 11000) throw e;
      return null;
    }
  }

  async credited(id: Types.ObjectId): Promise<boolean> {
    const { modifiedCount } = await this.walletTopUpModel.updateOne({ _id: id, status: "captured" }, { $set: { status: "credited", creditedAt: new Date() }, $unset: { checkAt: 1 } });
    return modifiedCount === 1;
  }

  async due(mode: PaymentMode | undefined, now: Date, limit: number): Promise<WalletTopUp[]> {
    return (
      await this.walletTopUpModel
        .find({ checkAt: { $lte: now }, $or: [{ status: "captured" }, ...(mode ? [{ mode }] : [])] })
        .sort({ checkAt: 1 })
        .limit(limit)
    ).map(WalletTopUpMapper.toDomain);
  }

  async notPaid(id: Types.ObjectId, next: Date | undefined): Promise<void> {
    await this.walletTopUpModel.updateOne({ _id: id, status: "created" }, { $inc: { checks: 1 }, ...(next ? { $set: { checkAt: next } } : { $set: { status: "abandoned" }, $unset: { checkAt: 1 } }) });
  }

  async postpone(id: Types.ObjectId, next: Date): Promise<void> {
    await this.walletTopUpModel.updateOne({ _id: id, checkAt: { $exists: true } }, { $set: { checkAt: next } });
  }
}
