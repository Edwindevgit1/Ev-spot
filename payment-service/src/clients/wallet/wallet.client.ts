import type { Types } from "mongoose";

/** Proof that a payment's money moved, written by the wallet in the same update as the balance. */
export interface EnergyMarker {
  key: string;
  amountPaise: number;
  balanceAfterPaise: number;
  at: Date;
  settled?: boolean;
}

export type PlanDebit = { status: "debited" | "already"; marker: EnergyMarker } | { status: "insufficient" } | { status: "fenced" };

/**
 * What this service asks of the wallet service. Every write is keyed, so it is safe to repeat after a lost answer. A refusal is
 * an AppError; no answer is a WalletUnavailableError.
 */
export abstract class WalletClient {
  abstract balanceOf(userId: string): Promise<number>;

  abstract debitTaken(userId: string, key: string): Promise<boolean>;

  abstract markerSeq(userId: string): Promise<number>;

  abstract fenceEnergyDebit(userId: string, key: string, gen: number): Promise<boolean>;

  abstract debitPlanOnce(userId: string, amountPaise: number, key: string, seen: number): Promise<PlanDebit>;

  abstract debitBlocked(userId: string, key: string, gen: number): Promise<boolean>;

  abstract recordPlanDebit(userId: string, marker: EnergyMarker, key: string, note: string): Promise<string>;

  abstract refundOnce(userId: string, amountPaise: number, key: string, bookingId: Types.ObjectId | undefined, note: string, seen?: number): Promise<string | null>;

  abstract settleEnergyMarker(userId: string, key: string): Promise<void>;

  /** Money added through Razorpay. */
  abstract topUpOnce(userId: string, amountPaise: number, key: string): Promise<{ added: boolean; balancePaise: number }>;
}
