import type { ObjectId } from "bson";

/** The booking fee the wallet holds for one idempotency key. */
export interface IRequestHold {
  key: string;
  gen: number;
  state: "held" | "released" | "settled";
  cycle?: number;
  at?: Date;
  bookingId?: ObjectId;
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
  userId: ObjectId;
  requestHolds?: IRequestHold[];
}

/**
 * What this service asks of the wallet service, which holds every balance. Every call it makes is safe to repeat: each one
 * is keyed (a request's idempotency key, a session's payment marker). A refusal is an AppError; no answer is a CoreUnavailableError.
 */
export abstract class WalletClient {
  /*
   * pay, refund and earn have no key, so repeating one after a lost answer would move money twice. Only the older paths that
   * run without the request and payment services use them; the running service never does, and the wallet service does not offer
   * them over the network.
   */
  abstract pay(userId: string, amountPaise: number, bookingId: ObjectId | undefined, note?: string): Promise<string>;

  abstract refund(userId: string, amountPaise: number, bookingId: ObjectId | undefined, note?: string): Promise<string>;

  abstract earn(ownerId: string, amountPaise: number, bookingId: ObjectId | undefined, note?: string): Promise<string>;

  abstract payForRequest(
    userId: string,
    amountPaise: number,
    bookingId: ObjectId,
    key: string,
    gen: number,
  ): Promise<{ status: "paid"; transactionId: string; cycle: number } | { status: "settled" | "fenced" }>;

  abstract refundForRequest(userId: string, amountPaise: number, bookingId: ObjectId, key: string, gen: number): Promise<boolean>;

  abstract refundBookingFee(
    userId: string,
    amountPaise: number,
    bookingId: ObjectId,
    key: string,
    cycle: number,
    note: string,
  ): Promise<{ status: "refunded"; transactionId: string } | { status: "already" | "untracked" }>;

  abstract dueHolds(cutoff: Date, now: Date): AsyncIterable<IWalletHolds> | Promise<IWalletHolds[]>;

  abstract recordFeeTaken(userId: string, amountPaise: number, key: string, cycle: number, bookingId?: ObjectId): Promise<void>;

  abstract adoptHold(userId: string, key: string, gen: number): Promise<boolean>;

  abstract releaseAbandonedHold(userId: string, amountPaise: number, key: string, gen: number): Promise<boolean>;

  abstract writeAbandonedLines(userId: string, amountPaise: number, key: string, cycle: number, bookingId?: ObjectId): Promise<void>;

  abstract deferHold(userId: string, key: string, attempts: number, retryAt: Date, reason: string): Promise<void>;

  abstract isFeeReleased(userId: string, key: string, cycle: number): Promise<boolean>;

  abstract settleRequest(userId: string, key: string, gen: number): Promise<boolean>;

  abstract requestHoldState(userId: string, key: string): Promise<{ gen: number; state: "held" | "released" | "settled" } | null>;

  abstract debitEnergyOnce(
    userId: string,
    amountPaise: number,
    key: string,
    now?: Date,
    gen?: number,
    seen?: number,
  ): Promise<{ status: "debited" | "already"; marker: IEnergyMarker } | { status: "insufficient" } | { status: "fenced" }>;

  abstract fenceEnergyDebit(userId: string, key: string, gen: number): Promise<boolean>;

  abstract markerSeq(userId: string): Promise<number>;

  abstract energyDebitExists(userId: string, key: string): Promise<boolean>;

  abstract settleEnergyMarker(userId: string, key: string): Promise<void>;

  abstract recordEnergyDebit(userId: string, marker: IEnergyMarker, key: string, note: string, bookingId?: ObjectId): Promise<string>;

  abstract creditEnergyOnce(ownerId: string, amountPaise: number, key: string, now?: Date, seen?: number): Promise<{ status: "credited" | "already"; marker: IEnergyMarker } | { status: "stale" }>;

  abstract recordEnergyCredit(ownerId: string, marker: IEnergyMarker, key: string, note: string, bookingId?: ObjectId): Promise<string>;

  abstract refundOnce(userId: string, amountPaise: number, key: string, bookingId: ObjectId | undefined, note: string, seen?: number): Promise<string | null>;

  /** The booking fees the wallet holds and has not finished with, for the operator's report. */
  abstract openHolds(): Promise<IWalletHolds[]>;
}
