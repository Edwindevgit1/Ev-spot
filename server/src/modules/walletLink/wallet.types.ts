/*
 * What this server reads of the wallet, as the wallet service (wallet-service/) sends it. The wallet and its rules are
 * there; nothing here stores or changes a balance.
 */
import type { Types } from "mongoose";

/** topup, booking and refund are the driver's. earning is money an owner is paid for a booking. subscription is an owner paying a plan. */
export const WALLET_TXN_TYPES = ["topup", "booking", "refund", "earning", "subscription"] as const;
export type WalletTxnType = (typeof WALLET_TXN_TYPES)[number];

export interface IWalletTransaction {
  _id: Types.ObjectId;
  userId: Types.ObjectId;
  type: WalletTxnType;
  direction: "credit" | "debit";
  amountPaise: number;
  balanceAfterPaise: number;
  note: string;
  bookingId?: Types.ObjectId;
  createdAt: Date;
}

/** Proof that a payment's money moved, written by the wallet in the same update as the balance. */
export interface IEnergyMarker {
  key: string;
  amountPaise: number;
  balanceAfterPaise: number;
  at: Date;
  settled?: boolean;
}

/** A booking fee the wallet holds for a request: only what this server looks at. */
export interface IRequestHold {
  key: string;
  bookingId?: Types.ObjectId;
  [other: string]: unknown;
}
export interface IWalletHolds {
  userId: unknown;
  requestHolds?: IRequestHold[];
}

export type PlanDebit = { status: "debited" | "already"; marker: IEnergyMarker } | { status: "insufficient" } | { status: "fenced" };

/** What paying a plan from the wallet needs. Every write is keyed, so it is safe to repeat after a lost answer. */
export interface IPlanWallet {
  balanceOf(userId: string): Promise<number>;
  debitTaken(userId: string, key: string): Promise<boolean>;
  markerSeq(userId: string): Promise<number>;
  fenceEnergyDebit(userId: string, key: string, gen: number): Promise<boolean>;
  debitPlanOnce(userId: string, amountPaise: number, key: string, seen: number): Promise<PlanDebit>;
  debitBlocked(userId: string, key: string, gen: number): Promise<boolean>;
  recordPlanDebit(userId: string, marker: IEnergyMarker, key: string, note: string): Promise<string>;
  refundOnce(userId: string, amountPaise: number, key: string, bookingId: Types.ObjectId | undefined, note: string, seen?: number): Promise<string | null>;
  settleEnergyMarker(userId: string, key: string): Promise<void>;
}

export interface LedgerFilter {
  type?: WalletTxnType;
  direction?: "credit" | "debit";
}

/** What the admin pages read. */
export interface IWalletReader {
  listLedger(filter: LedgerFilter, before: { at: Date; id: Types.ObjectId } | undefined, limit: number): Promise<IWalletTransaction[]>;
  listLedgerPage(filter: LedgerFilter, skip: number, limit: number): Promise<IWalletTransaction[]>;
  countLedger(filter: LedgerFilter): Promise<number>;
  platformTotalsByType(): Promise<Record<WalletTxnType, number>>;
  totalsByType(userId: string): Promise<Record<WalletTxnType, number>>;
  listTransactions(userId: string, limit: number): Promise<IWalletTransaction[]>;
  balanceOf(userId: string): Promise<number>;
}

export interface WalletTotals {
  /** Money in: top-ups and refunds together. */
  creditsPaise: number;
  /** Money out: what bookings took. */
  debitsPaise: number;
  topUpsPaise: number;
  refundsPaise: number;
  /** Money an owner was paid for bookings. */
  earningsPaise: number;
}

export const totalsFrom = (byType: Record<WalletTxnType, number>): WalletTotals => ({
  topUpsPaise: byType.topup,
  refundsPaise: byType.refund,
  earningsPaise: byType.earning,
  creditsPaise: byType.topup + byType.refund + byType.earning,
  debitsPaise: byType.booking + byType.subscription,
});

export interface IWalletTransactionDTO {
  id: string;
  type: WalletTxnType;
  direction: "credit" | "debit";
  amountPaise: number;
  balanceAfterPaise: number;
  note: string;
  /** The booking this money went to or came back from, when there is one. */
  bookingId?: string;
  createdAt: string;
}

export const toTransactionDTO = (t: IWalletTransaction): IWalletTransactionDTO => ({
  id: t._id.toString(),
  type: t.type,
  direction: t.direction,
  amountPaise: t.amountPaise,
  balanceAfterPaise: t.balanceAfterPaise,
  note: t.note,
  ...(t.bookingId ? { bookingId: t.bookingId.toString() } : {}),
  createdAt: t.createdAt.toISOString(),
});
