/*
 * The wallet and the platform commission, which the wallet and payment services hold. Every call this service makes to them is safe to
 * repeat: each one is keyed (a request's idempotency key, a session's payment marker, one commission record per session).
 */
import type { Types } from "mongoose";

/** The booking fee the wallet holds for one idempotency key. */
export interface IRequestHold {
  key: string;
  gen: number;
  state: "held" | "released" | "settled";
  cycle?: number;
  at?: Date;
  bookingId?: Types.ObjectId;
  owesLines?: boolean;
  lined?: boolean;
  attempts?: number;
  retryAt?: Date;
  lastError?: string;
}

/** Proof that one energy payment's money moved. */
export interface IEnergyMarker {
  key: string;
  amountPaise: number;
  balanceAfterPaise: number;
  at: Date;
  settled?: boolean;
  settledSeq?: number;
}

export interface IWalletHolds {
  userId: Types.ObjectId;
  requestHolds?: IRequestHold[];
}

type Id = Types.ObjectId;

export interface IWalletLedger {
  /*
   * pay, refund and earn have no key, so repeating one after a lost answer would move money twice. Only the older paths that
   * run without the request and payment services use them; the running service never does, and the wallet service does not offer
   * them over the network.
   */
  pay(userId: string, amountPaise: number, bookingId: Id | undefined, note?: string): Promise<string>;
  refund(userId: string, amountPaise: number, bookingId: Id | undefined, note?: string): Promise<string>;
  earn(ownerId: string, amountPaise: number, bookingId: Id | undefined, note?: string): Promise<string>;

  payForRequest(userId: string, amountPaise: number, bookingId: Id, key: string, gen: number): Promise<{ status: "paid"; transactionId: string; cycle: number } | { status: "settled" | "fenced" }>;
  refundForRequest(userId: string, amountPaise: number, bookingId: Id, key: string, gen: number): Promise<boolean>;
  refundBookingFee(
    userId: string,
    amountPaise: number,
    bookingId: Id,
    key: string,
    cycle: number,
    note: string,
  ): Promise<{ status: "refunded"; transactionId: string } | { status: "already" | "untracked" }>;
  dueHolds(cutoff: Date, now: Date): AsyncIterable<IWalletHolds> | Promise<IWalletHolds[]>;
  recordFeeTaken(userId: string, amountPaise: number, key: string, cycle: number, bookingId?: Id): Promise<void>;
  adoptHold(userId: string, key: string, gen: number): Promise<boolean>;
  releaseAbandonedHold(userId: string, amountPaise: number, key: string, gen: number): Promise<boolean>;
  writeAbandonedLines(userId: string, amountPaise: number, key: string, cycle: number, bookingId?: Id): Promise<void>;
  deferHold(userId: string, key: string, attempts: number, retryAt: Date, reason: string): Promise<void>;
  isFeeReleased(userId: string, key: string, cycle: number): Promise<boolean>;
  settleRequest(userId: string, key: string, gen: number): Promise<boolean>;
  requestHoldState(userId: string, key: string): Promise<{ gen: number; state: "held" | "released" | "settled" } | null>;
  debitEnergyOnce(
    userId: string,
    amountPaise: number,
    key: string,
    now?: Date,
    gen?: number,
    seen?: number,
  ): Promise<{ status: "debited" | "already"; marker: IEnergyMarker } | { status: "insufficient" } | { status: "fenced" }>;
  fenceEnergyDebit(userId: string, key: string, gen: number): Promise<boolean>;
  markerSeq(userId: string): Promise<number>;
  energyDebitExists(userId: string, key: string): Promise<boolean>;
  settleEnergyMarker(userId: string, key: string): Promise<void>;
  recordEnergyDebit(userId: string, marker: IEnergyMarker, key: string, note: string, bookingId?: Id): Promise<string>;
  creditEnergyOnce(ownerId: string, amountPaise: number, key: string, now?: Date, seen?: number): Promise<{ status: "credited" | "already"; marker: IEnergyMarker } | { status: "stale" }>;
  recordEnergyCredit(ownerId: string, marker: IEnergyMarker, key: string, note: string, bookingId?: Id): Promise<string>;
  refundOnce(userId: string, amountPaise: number, key: string, bookingId: Id | undefined, note: string, seen?: number): Promise<string | null>;
}

/** The parts of a booking or walk-in the commission needs. */
export interface CommissionSession {
  _id: Id;
  sessionKind?: "booking" | "walk_in";
  ownerId?: Id;
  stationId: Id;
  userId: Id;
}

export interface ICommissionRecord {
  _id: Id;
  bookingId: Id;
  grossPaise: number;
  commissionPercent: number;
  ownerNetPaise: number;
  commissionPaise: number;
}

export interface ICommission {
  split(session: CommissionSession, grossPaise: number): Promise<{ netPaise: number; record: ICommissionRecord | null; alreadyProcessed: boolean }>;
  decideFor(session: CommissionSession, grossPaise: number): Promise<{ netPaise: number; record: ICommissionRecord | null }>;
  findFor(sessionId: Id | string): Promise<ICommissionRecord | null>;
  markCredited(recordId: Id, walletTransactionId: string | null): Promise<void>;
}
