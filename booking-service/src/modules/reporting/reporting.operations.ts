/*
 * What the payment service reads of bookings and walk-ins: the admin dashboard's figures, and the records the money
 * reconciliation report compares with the wallet. Read only, a fixed list, behind the service key.
 */
import mongoose from "mongoose";
import { Booking } from "@/modules/booking/models/booking.model";
import { WalkIn } from "@/modules/walkin/models/walkIn.model";

/** Days are counted in India, where EV Spot runs, so a booking at 1 a.m. IST is that day's, not yesterday's. */
const TIME_ZONE = "Asia/Kolkata";
/** The most records one call answers. */
export const RECORDS_PAGE = 2000;

export type ReportingOperation = (...args: any[]) => Promise<unknown>;

interface ICountAndPaise {
  count: number;
  paise: number;
}

/** Adds up `{ n, paise }` rows from a $group, which is empty when nothing matches. */
const totalOf = (rows: { n?: number; paise?: number }[]): ICountAndPaise =>
  rows.reduce<ICountAndPaise>((t, r) => ({ count: t.count + (r.n ?? 0), paise: t.paise + (r.paise ?? 0) }), { count: 0, paise: 0 });

const owed = (match: Record<string, unknown>, paise: unknown) => [{ $match: match }, { $group: { _id: null, n: { $sum: 1 }, paise: { $sum: paise } } }] as mongoose.PipelineStage[];

/** Every figure the dashboard takes from bookings and walk-ins, in one read. `since` bounds the daily series. */
async function dashboardFigures(since: Date, recentLimit: number) {
  const net = { $ifNull: ["$payout.netPaise", "$payout.grossPaise"] };
  const both = async (match: Record<string, unknown>) => {
    const [bookings, walkIns] = await Promise.all([Booking.countDocuments(match), WalkIn.countDocuments(match)]);
    return bookings + walkIns;
  };
  const [totalBookings, ongoing, charging, completed, refunded, daily, energy, walkInEnergy, payouts, walkInPayouts, closureRefunds, feeRefunds, recent] = await Promise.all([
    Booking.countDocuments({}),
    Booking.countDocuments({ status: "ongoing" }),
    WalkIn.countDocuments({ status: "charging" }),
    both({ status: "completed" }),
    Booking.aggregate<{ total: number }>([{ $group: { _id: null, total: { $sum: "$refundedPaise" } } }]),
    Booking.aggregate<{ _id: string; n: number }>([
      { $match: { createdAt: { $gte: since } } },
      { $group: { _id: { $dateToString: { format: "%Y-%m-%d", date: "$createdAt", timezone: TIME_ZONE } }, n: { $sum: 1 } } },
    ]),
    // What drivers still owe: the energy of sessions awaiting payment, at the amount claimed or the amount due.
    Booking.aggregate<{ n: number; paise: number }>(owed({ status: "awaiting_payment" }, { $ifNull: ["$payment.amountPaise", "$energyDuePaise"] })),
    WalkIn.aggregate<{ n: number; paise: number }>(owed({ status: "awaiting_payment" }, { $ifNull: ["$payment.amountPaise", "$consumedPaise"] })),
    // What owners are still to be credited: the net once decided, else the gross.
    Booking.aggregate<{ n: number; paise: number }>(owed({ "payout.state": "pending" }, net)),
    WalkIn.aggregate<{ n: number; paise: number }>(owed({ "payout.state": "pending" }, net)),
    // Refunds a booking still owes its driver: the closure refund and the booking fee refund, each counted once.
    Booking.aggregate<{ n: number; paise: number }>(owed({ "closureRefund.state": "pending" }, "$closureRefund.amountPaise")),
    Booking.aggregate<{ n: number; paise: number }>(owed({ "refundObligation.state": "pending" }, "$refundObligation.amountPaise")),
    Booking.find({}, { userId: 1, stationName: 1, carLabel: 1, status: 1, amountPaise: 1, createdAt: 1 }).sort({ createdAt: -1 }).limit(recentLimit).lean(),
  ]);
  return {
    totalBookings,
    activeSessions: ongoing + charging,
    completedSessions: completed,
    refundedPaise: refunded[0]?.total ?? 0,
    daily: daily.map((r) => ({ day: r._id, count: r.n })),
    pendingDriverEnergy: totalOf([...energy, ...walkInEnergy]),
    pendingOwnerPayouts: totalOf([...payouts, ...walkInPayouts]),
    pendingDriverRefunds: totalOf([...closureRefunds, ...feeRefunds]),
    recent,
  };
}

const SESSION_FIELDS = {
  userId: 1,
  ownerId: 1,
  status: 1,
  ownerEarnedPaise: 1,
  updatedAt: 1,
  completedAt: 1,
  writtenOffAt: 1,
  "payment.state": 1,
  "payment.amountPaise": 1,
  "payout.state": 1,
  "payout.netPaise": 1,
  "payout.grossPaise": 1,
  "payout.commissionRecordId": 1,
};
const BOOKING_FIELDS = {
  ...SESSION_FIELDS,
  amountPaise: 1,
  bookingFeePaise: 1,
  energyPaise: 1,
  energyDuePaise: 1,
  refundedPaise: 1,
  paymentStatus: 1,
  clientRequestId: 1,
  holdCycle: 1,
  paymentTransactionId: 1,
  energyPaymentTransactionId: 1,
  refundTransactionId: 1,
  "refundObligation.state": 1,
  "closureRefund.state": 1,
};
const WALK_IN_FIELDS = { ...SESSION_FIELDS, consumedPaise: 1, paymentTransactionId: 1 };

/** One page of raw documents in id order, after `after`. No schema defaults: a record is reported as it is stored. */
async function page(collection: mongoose.mongo.Collection<any>, filter: Record<string, unknown>, projection: Record<string, number>, after: unknown, limit: unknown) {
  const size = Math.min(Math.max(Number(limit) || RECORDS_PAGE, 1), RECORDS_PAGE);
  return await collection
    .find({ ...filter, ...(after ? { _id: { $gt: after } } : {}) }, { projection })
    .sort({ _id: 1 })
    .limit(size)
    .toArray();
}

export function reportingOperations(): ReadonlyMap<string, ReportingOperation> {
  return new Map<string, ReportingOperation>([
    ["dashboard.figures", (since: Date, recentLimit: number) => dashboardFigures(since, Math.min(Math.max(Number(recentLimit) || 0, 1), 50))],
    // Refused requests leave a tombstone under a booking id, which has no status: it is not a booking.
    ["records.bookings", (after?: unknown, limit?: unknown) => page(Booking.collection, { status: { $exists: true } }, BOOKING_FIELDS, after, limit)],
    ["records.walkIns", (after?: unknown, limit?: unknown) => page(WalkIn.collection, {}, WALK_IN_FIELDS, after, limit)],
    ["records.count", async () => (await Booking.estimatedDocumentCount()) + (await WalkIn.estimatedDocumentCount())],
  ]);
}
