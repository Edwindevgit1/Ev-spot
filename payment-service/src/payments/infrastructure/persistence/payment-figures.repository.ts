import type { PaymentMode } from "../../domain/payment-mode";

/** A total for one mode; null is money from before the mode was stored. */
export interface ModeTotal {
  mode: PaymentMode | null;
  amountPaise: number;
  count: number;
}
export interface DailyTotal extends ModeTotal {
  day: string;
}

export interface RecentRevenue {
  _id: unknown;
  ownerId: unknown;
  planType: string;
  kind: string;
  amountPaise: number;
  mode?: PaymentMode;
  createdAt: Date;
}
export interface RecentCommission {
  _id: unknown;
  ownerId: unknown;
  commissionPaise: number;
  mode?: PaymentMode;
  createdAt: Date;
}

/** Read-only figures for the admin dashboard. Days are counted in India, where EV Spot runs. */
export abstract class PaymentFiguresRepository {
  abstract revenueByMode(): Promise<ModeTotal[]>;

  abstract commissionByMode(): Promise<ModeTotal[]>;

  abstract dailyRevenue(since: Date): Promise<DailyTotal[]>;

  abstract dailyCommission(since: Date): Promise<DailyTotal[]>;

  abstract recentRevenue(limit: number): Promise<RecentRevenue[]>;

  abstract recentCommissions(limit: number): Promise<RecentCommission[]>;
}
