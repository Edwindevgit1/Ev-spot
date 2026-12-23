/*
 * The records the reconciliation report reads, and what a finding is. Wallets and their history are in the wallet service's
 * database, plans in the subscription service's, their payments in the payment service's (see useWalletDatabase,
 * useSubscriptionDatabase, usePaymentDatabase); the rest is in this server's. Everything is read with the raw driver (`find` only):
 * no schema defaults are applied, nothing is cast or saved, and no index or collection can be created. Rows are made small as
 * they arrive (ids as shared strings, only the fields compared), because the whole database is compared in memory.
 */
import type { Collection, Db, Document, Filter } from "mongodb";
import mongoose from "mongoose";
import { SUBSCRIPTION_MESSAGES, WALLET_MESSAGES } from "../../shared/constants/messages.js";
import { Booking } from "../booking/models/booking.model.js";
import { WalkIn } from "../walkin/models/walkIn.model.js";

export type Check = "wallet_balance" | "duplicate_subscription_charge" | "payment_without_activation" | "activation_without_payment" | "session_records";

/** confirmed: the records contradict each other. ambiguous: they may still be completed, or are too old to say what they should be. */
export type Severity = "confirmed" | "ambiguous";

/** Record ids only: never names, contacts, notes, request keys or payment provider references. */
export interface Refs {
  userId?: string;
  walletId?: string;
  bookingId?: string;
  walkInId?: string;
  subscriptionId?: string;
  paymentIds?: string[];
  /** Rows of gateway_capture_reviews. */
  captureIds?: string[];
  lineIds?: string[];
}

export interface Finding {
  check: Check;
  code: string;
  severity: Severity;
  refs: Refs;
  /** The size of the discrepancy. */
  amountPaise?: number;
  expectedPaise?: number;
  actualPaise?: number;
  detail: string;
}

export interface Line {
  _id: string;
  userId: string;
  type: string;
  direction: "credit" | "debit";
  amountPaise: number;
  bookingId?: string;
  requestKey?: string;
  /** What the note says, for the three kinds of line that only their note tells apart. The note itself is not kept. */
  energy?: true;
  unusedRefund?: true;
  planRefund?: true;
  createdAt?: number;
}

export interface WalletRow {
  _id: string;
  userId: string;
  balancePaise: number;
  updatedAt?: Date;
  requestHolds?: { key: string; state: "held" | "released" | "settled"; cycle?: number; at?: Date; bookingId?: string; owesLines?: boolean }[];
  energyMarkers?: { key: string; amountPaise: number; at?: Date; settled?: boolean }[];
}

/* eslint-disable @typescript-eslint/no-explicit-any -- raw documents, including ones older than today's schemas */
export type Row = Record<string, any> & { _id: string };

/** Turns ObjectIds into strings, one string for each id however often it appears. */
type Pool = Map<string, string>;
const shared = (pool: Pool, text: string): string => {
  const found = pool.get(text);
  if (found !== undefined) return found;
  pool.set(text, text);
  return text;
};
function plain(value: any, pool: Pool): any {
  if (value === null || typeof value !== "object" || value instanceof Date) return value;
  if (value._bsontype === "ObjectId") return shared(pool, value.toString());
  if (Array.isArray(value)) return value.map((v) => plain(v, pool));
  const out: Record<string, unknown> = {};
  for (const key in value) out[key] = plain(value[key], pool);
  return out;
}

async function all<T>(collection: Collection<any>, projection: Document, filter: Filter<any> = {}, shape?: (row: any) => T): Promise<T[]> {
  const pool: Pool = new Map();
  const rows: T[] = [];
  for await (const doc of collection.find(filter, { projection, batchSize: 5000 })) {
    const row = plain(doc, pool);
    rows.push(shape ? shape(row) : (row as T));
  }
  return rows;
}

let walletDatabase: Db | undefined;
/** Where the wallet service keeps its collections. The report only reads them; give it a user that can do no more. */
export const useWalletDatabase = (db: Db): void => {
  walletDatabase = db;
};
const walletCollection = (name: "wallets" | "wallet_transactions") => {
  if (!walletDatabase) throw new Error("The report was not given the wallet database");
  return walletDatabase.collection(name);
};

let subscriptionDatabase: Db | undefined;
/** Where the subscription service keeps its collections. Read only, like the wallet database. */
export const useSubscriptionDatabase = (db: Db): void => {
  subscriptionDatabase = db;
};
const subscriptionCollection = (name: "owner_subscriptions") => {
  if (!subscriptionDatabase) throw new Error("The report was not given the subscription database");
  return subscriptionDatabase.collection(name);
};

let paymentDatabase: Db | undefined;
/** Where the payment service keeps its collections. Read only, like the wallet database. */
export const usePaymentDatabase = (db: Db): void => {
  paymentDatabase = db;
};
const paymentCollection = (name: "commission_transactions" | "subscription_payments" | "gateway_capture_reviews" | "revenue_entries") => {
  if (!paymentDatabase) throw new Error("The report was not given the payment database");
  return paymentDatabase.collection(name);
};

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
const WALLET_FIELDS = {
  userId: 1,
  balancePaise: 1,
  updatedAt: 1,
  "requestHolds.key": 1,
  "requestHolds.state": 1,
  "requestHolds.cycle": 1,
  "requestHolds.at": 1,
  "requestHolds.bookingId": 1,
  "requestHolds.owesLines": 1,
  "energyMarkers.key": 1,
  "energyMarkers.amountPaise": 1,
  "energyMarkers.at": 1,
  "energyMarkers.settled": 1,
};
const LINE_FIELDS = { userId: 1, type: 1, direction: 1, amountPaise: 1, bookingId: 1, requestKey: 1, note: 1, createdAt: 1 };

const toLine = (row: any): Line => {
  const line: Line = { _id: row._id, userId: row.userId, type: row.type, direction: row.direction === "credit" ? "credit" : "debit", amountPaise: row.amountPaise };
  if (row.bookingId) line.bookingId = row.bookingId;
  if (row.requestKey) line.requestKey = row.requestKey;
  if (row.note?.startsWith(WALLET_MESSAGES.ENERGY_CHARGE_NOTE)) line.energy = true;
  if (row.note === WALLET_MESSAGES.REFUND_UNUSED_NOTE) line.unusedRefund = true;
  if (row.note === SUBSCRIPTION_MESSAGES.WALLET_REFUND_NOTE) line.planRefund = true;
  if (row.createdAt) line.createdAt = row.createdAt.getTime();
  return line;
};

export const readWallets = () => all<WalletRow>(walletCollection("wallets"), WALLET_FIELDS);
export const readWallet = async (userId: string) => (await all<WalletRow>(walletCollection("wallets"), WALLET_FIELDS, { userId: new mongoose.Types.ObjectId(userId) }))[0];
export const readLines = () => all<Line>(walletCollection("wallet_transactions"), LINE_FIELDS, {}, toLine);
export const readLinesOf = (userId: string) => all<Line>(walletCollection("wallet_transactions"), LINE_FIELDS, { userId: new mongoose.Types.ObjectId(userId) }, toLine);
/** Refused requests leave a tombstone under a booking id, which has no status: it is not a booking. */
export const readBookings = () =>
  all<Row>(
    Booking.collection,
    {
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
    },
    { status: { $exists: true } },
  );
export const readWalkIns = () => all<Row>(WalkIn.collection, { ...SESSION_FIELDS, consumedPaise: 1, paymentTransactionId: 1 });
export const readCommissions = () =>
  all<Row>(paymentCollection("commission_transactions"), {
    ownerId: 1,
    subscriptionId: 1,
    bookingId: 1,
    grossPaise: 1,
    commissionPercent: 1,
    originalCommissionPaise: 1,
    commissionPaise: 1,
    ownerNetPaise: 1,
    refundedPaise: 1,
    ownerWalletTransactionId: 1,
    createdAt: 1,
  });
export const readSubscriptions = () =>
  all<Row>(subscriptionCollection("owner_subscriptions"), { ownerId: 1, planType: 1, status: 1, pricing: 1, startDate: 1, expiryDate: 1, endedAt: 1, agreementAcceptedAt: 1, updatedAt: 1 });
export const readPayments = () =>
  all<Row>(paymentCollection("subscription_payments"), {
    ownerId: 1,
    subscriptionId: 1,
    kind: 1,
    amountPaise: 1,
    status: 1,
    provider: 1,
    providerOrderId: 1,
    mode: 1,
    providerPaymentId: 1,
    capturedAt: 1,
    returnedAt: 1,
    extraCaptures: 1,
    paidAt: 1,
    periodStart: 1,
    periodEnd: 1,
    createdAt: 1,
    updatedAt: 1,
  });
export const readCaptureReviews = () => all<Row>(paymentCollection("gateway_capture_reviews"), { orderId: 1, providerPaymentId: 1, reason: 1, paymentId: 1, ownerId: 1, amountPaise: 1, createdAt: 1 });
export const readRevenue = () => all<Row>(paymentCollection("revenue_entries"), { paymentId: 1, ownerId: 1, amountPaise: 1, createdAt: 1 });

/** Roughly how much there is to read, from the collections' own counts (no scan). */
export const countRecords = async (): Promise<number> =>
  (
    await Promise.all(
      [Booking.collection, WalkIn.collection, walletCollection("wallets"), walletCollection("wallet_transactions"), paymentCollection("subscription_payments")].map((c) => c.estimatedDocumentCount()),
    )
  ).reduce((a, b) => a + b, 0);

/** Whether something was written too lately to be judged. */
export type Recent = (at?: Date | number) => boolean;

export const signed = (l: Line): number => (l.direction === "credit" ? l.amountPaise : -l.amountPaise);
export const sum = (lines: Line[]): number => lines.reduce((n, l) => n + l.amountPaise, 0);
export const ids = (rows: { _id: string }[]): string[] => rows.map((r) => r._id);

export function groupBy<T>(rows: T[], keyOf: (row: T) => string | undefined): Map<string, T[]> {
  const map = new Map<string, T[]>();
  for (const row of rows) {
    const key = keyOf(row);
    if (key === undefined) continue;
    const list = map.get(key);
    if (list) list.push(row);
    else map.set(key, [row]);
  }
  return map;
}
