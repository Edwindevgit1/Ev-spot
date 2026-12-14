import type { Types } from "mongoose";
import { Booking } from "../../booking/models/booking.model.js";
import { Station } from "../../station/models/station.model.js";
import { User } from "../../auth/models/user/user.model.js";
import { CommissionTransaction, RevenueEntry } from "../../subscription/models/subscription.model.js";
import type { PaymentMode } from "../../subscription/constants/subscription.constants.js";
import { WalkIn } from "../../walkin/models/walkIn.model.js";
import type {
  IAdminDashboardRepository,
  ICountAndPaise,
  IDailyTotal,
  IModeTotal,
  IRawBooking,
  IRawCommission,
  IRawRevenue,
  IRawStation,
  IRawStationReview,
  IRawUser,
} from "../interfaces/repository/IAdminDashboardRepository.js";

/** Days are counted in India, where EV Spot runs, so a booking at 1 a.m. IST is that day's, not yesterday's. */
const TIME_ZONE = "Asia/Kolkata";
const dayOf = (field: string) => ({ $dateToString: { format: "%Y-%m-%d", date: field, timezone: TIME_ZONE } });

/** Adds up `{ n, paise }` rows from a $group, which is empty when nothing matches. */
const totalOf = (rows: { n?: number; paise?: number }[]): ICountAndPaise =>
  rows.reduce<ICountAndPaise>((t, r) => ({ count: t.count + (r.n ?? 0), paise: t.paise + (r.paise ?? 0) }), { count: 0, paise: 0 });

/** Read-only aggregations behind the admin dashboard. Nothing here writes. */
export class AdminDashboardRepository implements IAdminDashboardRepository {
  countUsers(role: "user" | "owner"): Promise<number> {
    return User.countDocuments({ role });
  }

  countUsersCreatedSince(since: Date): Promise<number> {
    return User.countDocuments({ role: "user", createdAt: { $gte: since } });
  }

  countApprovedStations(): Promise<number> {
    return Station.countDocuments({ reviewStatus: "approved" });
  }

  countBookings(): Promise<number> {
    return Booking.countDocuments({});
  }

  async countActiveSessions(): Promise<number> {
    const [bookings, walkIns] = await Promise.all([Booking.countDocuments({ status: "ongoing" }), WalkIn.countDocuments({ status: "charging" })]);
    return bookings + walkIns;
  }

  async countCompletedSessions(): Promise<number> {
    const [bookings, walkIns] = await Promise.all([Booking.countDocuments({ status: "completed" }), WalkIn.countDocuments({ status: "completed" })]);
    return bookings + walkIns;
  }

  async sumBookingRefunds(): Promise<number> {
    const [row] = await Booking.aggregate<{ total: number }>([{ $group: { _id: null, total: { $sum: "$refundedPaise" } } }]);
    return row?.total ?? 0;
  }

  async dailyBookingCounts(since: Date): Promise<{ day: string; count: number }[]> {
    const rows = await Booking.aggregate<{ _id: string; n: number }>([{ $match: { createdAt: { $gte: since } } }, { $group: { _id: dayOf("$createdAt"), n: { $sum: 1 } } }]);
    return rows.map((r) => ({ day: r._id, count: r.n }));
  }

  async subscriptionRevenueByMode(): Promise<IModeTotal[]> {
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

  async dailySubscriptionRevenue(since: Date): Promise<IDailyTotal[]> {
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

  /** What drivers still owe: the energy of sessions awaiting payment, at the amount claimed or the amount due. */
  async pendingDriverEnergy(): Promise<ICountAndPaise> {
    const [bookings, walkIns] = await Promise.all([
      Booking.aggregate<{ n: number; paise: number }>([
        { $match: { status: "awaiting_payment" } },
        { $group: { _id: null, n: { $sum: 1 }, paise: { $sum: { $ifNull: ["$payment.amountPaise", "$energyDuePaise"] } } } },
      ]),
      WalkIn.aggregate<{ n: number; paise: number }>([
        { $match: { status: "awaiting_payment" } },
        { $group: { _id: null, n: { $sum: 1 }, paise: { $sum: { $ifNull: ["$payment.amountPaise", "$consumedPaise"] } } } },
      ]),
    ]);
    return totalOf([...bookings, ...walkIns]);
  }

  /** What owners are still to be credited for completed or cancelled sessions: the net once decided, else the gross. */
  async pendingOwnerPayouts(): Promise<ICountAndPaise> {
    const [bookings, walkIns] = await Promise.all([
      Booking.aggregate<{ n: number; paise: number }>([
        { $match: { "payout.state": "pending" } },
        { $group: { _id: null, n: { $sum: 1 }, paise: { $sum: { $ifNull: ["$payout.netPaise", "$payout.grossPaise"] } } } },
      ]),
      WalkIn.aggregate<{ n: number; paise: number }>([
        { $match: { "payout.state": "pending" } },
        { $group: { _id: null, n: { $sum: 1 }, paise: { $sum: { $ifNull: ["$payout.netPaise", "$payout.grossPaise"] } } } },
      ]),
    ]);
    return totalOf([...bookings, ...walkIns]);
  }

  /** Refunds a booking still owes its driver: the closure refund and the booking fee refund, each counted once. */
  async pendingDriverRefunds(): Promise<ICountAndPaise> {
    const [closure, fee] = await Promise.all([
      Booking.aggregate<{ n: number; paise: number }>([{ $match: { "closureRefund.state": "pending" } }, { $group: { _id: null, n: { $sum: 1 }, paise: { $sum: "$closureRefund.amountPaise" } } }]),
      Booking.aggregate<{ n: number; paise: number }>([
        { $match: { "refundObligation.state": "pending" } },
        { $group: { _id: null, n: { $sum: 1 }, paise: { $sum: "$refundObligation.amountPaise" } } },
      ]),
    ]);
    return totalOf([...closure, ...fee]);
  }

  recentBookings(limit: number): Promise<IRawBooking[]> {
    return Booking.find({}, { userId: 1, stationName: 1, carLabel: 1, status: 1, amountPaise: 1, createdAt: 1 }).sort({ createdAt: -1 }).limit(limit).lean() as unknown as Promise<IRawBooking[]>;
  }

  recentUsers(limit: number): Promise<IRawUser[]> {
    return User.find({ role: { $in: ["user", "owner"] } }, { name: 1, role: 1, createdAt: 1 })
      .sort({ createdAt: -1 })
      .limit(limit)
      .lean() as unknown as Promise<IRawUser[]>;
  }

  /** Stations still waiting for review, the longest-waiting first. */
  pendingStations(limit: number): Promise<IRawStation[]> {
    return Station.find({ reviewStatus: "pending" }, { name: 1, code: 1, ownerId: 1, createdAt: 1, reviewStatus: 1 }).sort({ createdAt: 1 }).limit(limit).lean() as unknown as Promise<IRawStation[]>;
  }

  recentSubscriptionRevenue(limit: number): Promise<IRawRevenue[]> {
    return RevenueEntry.find({}, { ownerId: 1, planType: 1, kind: 1, amountPaise: 1, mode: 1, createdAt: 1 }).sort({ createdAt: -1 }).limit(limit).lean() as unknown as Promise<IRawRevenue[]>;
  }

  recentCommissions(limit: number): Promise<IRawCommission[]> {
    return CommissionTransaction.find({}, { ownerId: 1, commissionPaise: 1, mode: 1, createdAt: 1 }).sort({ createdAt: -1 }).limit(limit).lean() as unknown as Promise<IRawCommission[]>;
  }

  recentStationReviews(limit: number): Promise<IRawStationReview[]> {
    return Station.find({ reviewedAt: { $ne: null } }, { name: 1, code: 1, ownerId: 1, reviewStatus: 1, reviewedAt: 1 })
      .sort({ reviewedAt: -1 })
      .limit(limit)
      .lean() as unknown as Promise<IRawStationReview[]>;
  }

  async userNames(ids: Types.ObjectId[]): Promise<Map<string, string>> {
    const users = await User.find({ _id: { $in: ids } }, { name: 1 }).lean();
    return new Map(users.map((u) => [String(u._id), u.name]));
  }
}
