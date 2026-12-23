import type { Types } from "mongoose";
import type { PaymentMode } from "../../../paymentLink/payment.types.js";

/** Raw figures for the admin dashboard. Each method answers one question; the service works out what they mean. */

export interface IDailyTotal {
  /** Asia/Kolkata calendar day, YYYY-MM-DD. */
  day: string;
  /** Null for records without a payment mode. */
  mode: PaymentMode | null;
  amountPaise: number;
  count: number;
}

export interface IModeTotal {
  /** Null for records without a payment mode. */
  mode: PaymentMode | null;
  amountPaise: number;
  count: number;
}

export interface ICountAndPaise {
  count: number;
  paise: number;
}

export interface IRawBooking {
  _id: Types.ObjectId;
  userId: Types.ObjectId;
  stationName: string;
  carLabel: string;
  status: string;
  amountPaise: number;
  createdAt: Date;
}

export interface IRawStation {
  _id: Types.ObjectId;
  name: string;
  code: string;
  ownerId: Types.ObjectId;
  createdAt: Date;
  reviewStatus: string;
}

export interface IRawStationReview {
  _id: Types.ObjectId;
  name: string;
  code: string;
  ownerId: Types.ObjectId;
  reviewStatus: string;
  reviewedAt: Date;
}

export interface IRawUser {
  _id: Types.ObjectId;
  name: string;
  role: string;
  createdAt: Date;
}

export interface IRawRevenue {
  _id: Types.ObjectId;
  ownerId: Types.ObjectId;
  planType: string;
  kind: string;
  amountPaise: number;
  mode?: PaymentMode;
  createdAt: Date;
}

export interface IRawCommission {
  _id: Types.ObjectId;
  ownerId: Types.ObjectId;
  commissionPaise: number;
  mode?: PaymentMode;
  createdAt: Date;
}

/** What the payment service adds up of plans and commission. */
export interface IPlanFigures {
  revenueByMode(): Promise<IModeTotal[]>;
  commissionByMode(): Promise<IModeTotal[]>;
  dailyRevenue(since: Date): Promise<IDailyTotal[]>;
  dailyCommission(since: Date): Promise<IDailyTotal[]>;
  recentRevenue(limit: number): Promise<IRawRevenue[]>;
  recentCommissions(limit: number): Promise<IRawCommission[]>;
}

export interface IAdminDashboardRepository {
  countUsers(role: "user" | "owner"): Promise<number>;
  countUsersCreatedSince(since: Date): Promise<number>;
  countApprovedStations(): Promise<number>;
  countBookings(): Promise<number>;
  countActiveSessions(): Promise<number>;
  countCompletedSessions(): Promise<number>;
  sumBookingRefunds(): Promise<number>;
  /** Bookings per Asia/Kolkata day, from `since`. */
  dailyBookingCounts(since: Date): Promise<{ day: string; count: number }[]>;
  /** Every subscription payment that became revenue, added up per mode. All time. */
  subscriptionRevenueByMode(): Promise<IModeTotal[]>;
  /** Every commission record added up per mode (commission still due after refunds). All time. */
  commissionByMode(): Promise<IModeTotal[]>;
  /** Subscription payments that became revenue, per day and mode, from `since`. */
  dailySubscriptionRevenue(since: Date): Promise<IDailyTotal[]>;
  /** Commission records per day and mode, from `since`. Commission still due after refunds. */
  dailyCommission(since: Date): Promise<IDailyTotal[]>;
  pendingDriverEnergy(): Promise<ICountAndPaise>;
  pendingOwnerPayouts(): Promise<ICountAndPaise>;
  pendingDriverRefunds(): Promise<ICountAndPaise>;
  recentBookings(limit: number): Promise<IRawBooking[]>;
  recentUsers(limit: number): Promise<IRawUser[]>;
  pendingStations(limit: number): Promise<IRawStation[]>;
  recentSubscriptionRevenue(limit: number): Promise<IRawRevenue[]>;
  recentCommissions(limit: number): Promise<IRawCommission[]>;
  recentStationReviews(limit: number): Promise<IRawStationReview[]>;
  /** Names of the accounts with these ids. Unknown ids are left out. */
  userNames(ids: Types.ObjectId[]): Promise<Map<string, string>>;
}
