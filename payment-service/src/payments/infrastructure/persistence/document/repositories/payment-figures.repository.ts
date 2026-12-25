import { Injectable } from "@nestjs/common";
import { InjectModel } from "@nestjs/mongoose";
import type { Model } from "mongoose";
import type { PaymentMode } from "../../../../domain/payment-mode";
import type { DailyTotal, ModeTotal, PaymentFiguresRepository, RecentCommission, RecentRevenue } from "../../payment-figures.repository";
import { CommissionTransactionSchemaClass } from "../entities/commission-transaction.schema";
import { RevenueEntrySchemaClass } from "../entities/revenue-entry.schema";

/** Days are counted in India, where EV Spot runs, so a payment at 1 a.m. IST is that day's, not yesterday's. */
const TIME_ZONE = "Asia/Kolkata";
const dayOf = (field: string) => ({ $dateToString: { format: "%Y-%m-%d", date: field, timezone: TIME_ZONE } });

@Injectable()
export class PaymentFiguresDocumentRepository implements PaymentFiguresRepository {
  constructor(
    @InjectModel(RevenueEntrySchemaClass.name) private readonly revenueEntryModel: Model<RevenueEntrySchemaClass>,
    @InjectModel(CommissionTransactionSchemaClass.name) private readonly commissionTransactionModel: Model<CommissionTransactionSchemaClass>,
  ) {}

  async revenueByMode(): Promise<ModeTotal[]> {
    const rows = await this.revenueEntryModel.aggregate<{ _id: PaymentMode | null; paise: number; n: number }>([
      { $group: { _id: { $ifNull: ["$mode", null] }, paise: { $sum: "$amountPaise" }, n: { $sum: 1 } } },
    ]);
    return rows.map((r) => ({ mode: r._id, amountPaise: r.paise, count: r.n }));
  }

  async commissionByMode(): Promise<ModeTotal[]> {
    const rows = await this.commissionTransactionModel.aggregate<{ _id: PaymentMode | null; paise: number; n: number }>([
      { $group: { _id: { $ifNull: ["$mode", null] }, paise: { $sum: "$commissionPaise" }, n: { $sum: 1 } } },
    ]);
    return rows.map((r) => ({ mode: r._id, amountPaise: r.paise, count: r.n }));
  }

  async dailyRevenue(since: Date): Promise<DailyTotal[]> {
    const rows = await this.revenueEntryModel.aggregate<{ _id: { day: string; mode: PaymentMode | null }; paise: number; n: number }>([
      { $match: { createdAt: { $gte: since } } },
      { $group: { _id: { day: dayOf("$createdAt"), mode: { $ifNull: ["$mode", null] } }, paise: { $sum: "$amountPaise" }, n: { $sum: 1 } } },
    ]);
    return rows.map((r) => ({ day: r._id.day, mode: r._id.mode, amountPaise: r.paise, count: r.n }));
  }

  async dailyCommission(since: Date): Promise<DailyTotal[]> {
    const rows = await this.commissionTransactionModel.aggregate<{ _id: { day: string; mode: PaymentMode | null }; paise: number; n: number }>([
      { $match: { createdAt: { $gte: since } } },
      { $group: { _id: { day: dayOf("$createdAt"), mode: { $ifNull: ["$mode", null] } }, paise: { $sum: "$commissionPaise" }, n: { $sum: 1 } } },
    ]);
    return rows.map((r) => ({ day: r._id.day, mode: r._id.mode, amountPaise: r.paise, count: r.n }));
  }

  async recentRevenue(limit: number): Promise<RecentRevenue[]> {
    return await this.revenueEntryModel.find({}, { ownerId: 1, planType: 1, kind: 1, amountPaise: 1, mode: 1, createdAt: 1 }).sort({ createdAt: -1 }).limit(limit).lean<RecentRevenue[]>();
  }

  async recentCommissions(limit: number): Promise<RecentCommission[]> {
    return await this.commissionTransactionModel.find({}, { ownerId: 1, commissionPaise: 1, mode: 1, createdAt: 1 }).sort({ createdAt: -1 }).limit(limit).lean<RecentCommission[]>();
  }
}
