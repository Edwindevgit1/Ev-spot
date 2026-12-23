import type { PaymentMode } from "../constants/payment.constants";
import { CommissionTransaction, RevenueEntry } from "../models/payment.model";

/** A total for one mode; null is money from before the mode was stored. */
export interface IModeTotal {
  mode: PaymentMode | null;
  amountPaise: number;
  count: number;
}
export interface IDailyTotal extends IModeTotal {
  day: string;
}

/** Days are counted in India, where EV Spot runs, so a payment at 1 a.m. IST is that day's, not yesterday's. */
const TIME_ZONE = "Asia/Kolkata";
const dayOf = (field: string) => ({ $dateToString: { format: "%Y-%m-%d", date: field, timezone: TIME_ZONE } });

export interface IRecentRevenue {
  _id: unknown;
  ownerId: unknown;
  planType: string;
  kind: string;
  amountPaise: number;
  mode?: PaymentMode;
  createdAt: Date;
}
export interface IRecentCommission {
  _id: unknown;
  ownerId: unknown;
  commissionPaise: number;
  mode?: PaymentMode;
  createdAt: Date;
}

/** Read-only figures for the admin dashboard. */
export class PaymentFiguresRepository {
  async revenueByMode(): Promise<IModeTotal[]> {
    const rows = await RevenueEntry.aggregate<{ _id: PaymentMode | null; paise: number; n: number }>([
      { $group: { _id: { $ifNull: ["$mode", null] }, paise: { $sum: "$amountPaise" }, n: { $sum: 1 } } },
    ]);
    return rows.map((r) => ({ mode: r._id, amountPaise: r.paise, count: r.n }));
  }

  async commissionByMode(): Promise<IModeTotal[]> {
    const rows = await CommissionTransaction.aggregate<{ _id: PaymentMode | null; paise: number; n: number }>([
      { $group: { _id: { $ifNull: ["$mode", null] }, paise: { $sum: "$commissionPaise" }, n: { $sum: 1 } } },
    ]);
    return rows.map((r) => ({ mode: r._id, amountPaise: r.paise, count: r.n }));
  }

  async dailyRevenue(since: Date): Promise<IDailyTotal[]> {
    const rows = await RevenueEntry.aggregate<{ _id: { day: string; mode: PaymentMode | null }; paise: number; n: number }>([
      { $match: { createdAt: { $gte: since } } },
      { $group: { _id: { day: dayOf("$createdAt"), mode: { $ifNull: ["$mode", null] } }, paise: { $sum: "$amountPaise" }, n: { $sum: 1 } } },
    ]);
    return rows.map((r) => ({ day: r._id.day, mode: r._id.mode, amountPaise: r.paise, count: r.n }));
  }

  async dailyCommission(since: Date): Promise<IDailyTotal[]> {
    const rows = await CommissionTransaction.aggregate<{ _id: { day: string; mode: PaymentMode | null }; paise: number; n: number }>([
      { $match: { createdAt: { $gte: since } } },
      { $group: { _id: { day: dayOf("$createdAt"), mode: { $ifNull: ["$mode", null] } }, paise: { $sum: "$commissionPaise" }, n: { $sum: 1 } } },
    ]);
    return rows.map((r) => ({ day: r._id.day, mode: r._id.mode, amountPaise: r.paise, count: r.n }));
  }

  async recentRevenue(limit: number): Promise<IRecentRevenue[]> {
    return await RevenueEntry.find({}, { ownerId: 1, planType: 1, kind: 1, amountPaise: 1, mode: 1, createdAt: 1 }).sort({ createdAt: -1 }).limit(limit).lean<IRecentRevenue[]>();
  }

  async recentCommissions(limit: number): Promise<IRecentCommission[]> {
    return await CommissionTransaction.find({}, { ownerId: 1, commissionPaise: 1, mode: 1, createdAt: 1 }).sort({ createdAt: -1 }).limit(limit).lean<IRecentCommission[]>();
  }
}
