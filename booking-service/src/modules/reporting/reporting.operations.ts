/*
 * What the payment service reads of bookings and walk-ins: the admin dashboard's figures, and the records the money
 * reconciliation report compares with the wallet. Read only, a fixed list, behind the service key.
 */
import { pool } from "@/config/db";
import type { Collection, Filter, IRecord } from "@/shared/db/documents";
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

const add = (a: ICountAndPaise, b: ICountAndPaise): ICountAndPaise => ({ count: a.count + b.count, paise: a.paise + b.paise });

/** A field of the record as a number. The paths are written here, never taken from a request. */
const amount = (path: string) => `(doc #>> '{${path}}')::numeric`;
const NET = `coalesce(${amount("payout,netPaise")}, ${amount("payout,grossPaise")})`;

/** How many records match, and what `paise` adds up to over them. */
async function owed(table: "bookings" | "walk_in_sessions", condition: string, paise: string): Promise<ICountAndPaise> {
  const { rows } = await pool().query<{ n: string; paise: string }>(`SELECT count(*) AS n, coalesce(sum(${paise}), 0) AS paise FROM ${table} WHERE ${condition}`);
  return { count: Number(rows[0]!.n), paise: Number(rows[0]!.paise) };
}

const pending = (field: "payout" | "closureRefund" | "refundObligation") => `doc #>> '{${field},state}' = 'pending'`;
const AWAITING = "doc ->> 'status' = 'awaiting_payment'";

/** Every figure the dashboard takes from bookings and walk-ins, in one read. `since` bounds the daily series. */
async function dashboardFigures(since: Date, recentLimit: number) {
  const both = async (match: Filter) => {
    const [bookings, walkIns] = await Promise.all([Booking.countDocuments(match), WalkIn.countDocuments(match)]);
    return bookings + walkIns;
  };
  const [totalBookings, ongoing, charging, completed, refunded, daily, energy, walkInEnergy, payouts, walkInPayouts, closureRefunds, feeRefunds, recent] = await Promise.all([
    // A tombstone of a refused request has no status: it is not a booking.
    Booking.countDocuments({ status: { $exists: true } }),
    Booking.countDocuments({ status: "ongoing" }),
    WalkIn.countDocuments({ status: "charging" }),
    both({ status: "completed" }),
    owed("bookings", "true", amount("refundedPaise")),
    pool().query<{ day: string; n: string }>(
      `SELECT to_char((doc ->> 'createdAt')::timestamptz AT TIME ZONE $2, 'YYYY-MM-DD') AS day, count(*) AS n FROM bookings WHERE doc ->> 'createdAt' >= $1 GROUP BY 1`,
      [new Date(since).toISOString(), TIME_ZONE],
    ),
    // What drivers still owe: the energy of sessions awaiting payment, at the amount claimed or the amount due.
    owed("bookings", AWAITING, `coalesce(${amount("payment,amountPaise")}, ${amount("energyDuePaise")})`),
    owed("walk_in_sessions", AWAITING, `coalesce(${amount("payment,amountPaise")}, ${amount("consumedPaise")})`),
    // What owners are still to be credited: the net once decided, else the gross.
    owed("bookings", pending("payout"), NET),
    owed("walk_in_sessions", pending("payout"), NET),
    // Refunds a booking still owes its driver: the closure refund and the booking fee refund, each counted once.
    owed("bookings", pending("closureRefund"), amount("closureRefund,amountPaise")),
    owed("bookings", pending("refundObligation"), amount("refundObligation,amountPaise")),
    Booking.find({ status: { $exists: true } }, { userId: 1, stationName: 1, carLabel: 1, status: 1, amountPaise: 1, createdAt: 1 })
      .sort({ createdAt: -1 })
      .limit(recentLimit),
  ]);
  return {
    totalBookings,
    activeSessions: ongoing + charging,
    completedSessions: completed,
    refundedPaise: refunded.paise,
    daily: daily.rows.map((r) => ({ day: r.day, count: Number(r.n) })),
    pendingDriverEnergy: add(energy, walkInEnergy),
    pendingOwnerPayouts: add(payouts, walkInPayouts),
    pendingDriverRefunds: add(closureRefunds, feeRefunds),
    recent: recent.map((r) => r.toObject()),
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

/** One page of records in id order, after `after`: a record is reported as it is stored. */
async function page<T extends IRecord>(collection: Collection<T>, filter: Filter, projection: Record<string, number>, after: unknown, limit: unknown) {
  const size = Math.min(Math.max(Number(limit) || RECORDS_PAGE, 1), RECORDS_PAGE);
  const records = await collection
    .find({ ...filter, ...(after ? { _id: { $gt: after } } : {}) }, projection)
    .sort({ _id: 1 })
    .limit(size);
  return records.map((r) => r.toObject());
}

export function reportingOperations(): ReadonlyMap<string, ReportingOperation> {
  return new Map<string, ReportingOperation>([
    ["dashboard.figures", (since: Date, recentLimit: number) => dashboardFigures(since, Math.min(Math.max(Number(recentLimit) || 0, 1), 50))],
    // Refused requests leave a tombstone under a booking id, which has no status: it is not a booking.
    ["records.bookings", (after?: unknown, limit?: unknown) => page(Booking, { status: { $exists: true } }, BOOKING_FIELDS, after, limit)],
    ["records.walkIns", (after?: unknown, limit?: unknown) => page(WalkIn, {}, WALK_IN_FIELDS, after, limit)],
    ["records.count", async () => (await Booking.countDocuments()) + (await WalkIn.countDocuments())],
  ]);
}
