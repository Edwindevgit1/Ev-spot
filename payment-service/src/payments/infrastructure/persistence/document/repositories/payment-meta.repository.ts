import { Injectable } from "@nestjs/common";
import { InjectModel } from "@nestjs/mongoose";
import type { Model } from "mongoose";
import { type PaymentMetaSource, READY_ID } from "../../../../domain/payment-meta";
import type { PaymentMetaRepository } from "../../payment-meta.repository";
import { PaymentMetaSchemaClass } from "../entities/payment-meta.schema";

/** The collections that moved to the subscription service. Until they are copied there, their count says so. */
const MOVED = ["subscription_plans", "owner_subscriptions"];

@Injectable()
export class PaymentMetaDocumentRepository implements PaymentMetaRepository {
  constructor(@InjectModel(PaymentMetaSchemaClass.name) private readonly paymentMetaModel: Model<PaymentMetaSchemaClass>) {}

  async ready(): Promise<boolean> {
    return !!(await this.paymentMetaModel.exists({ _id: READY_ID }));
  }

  async markReady(source: PaymentMetaSource): Promise<void> {
    await this.paymentMetaModel.updateOne({ _id: READY_ID }, { $setOnInsert: { source, at: new Date() } }, { upsert: true });
  }

  async movedPlanCount(): Promise<number> {
    const counts = await Promise.all(MOVED.map((name) => this.paymentMetaModel.db.collection(name).countDocuments()));
    return counts.reduce((a, b) => a + b, 0);
  }
}
