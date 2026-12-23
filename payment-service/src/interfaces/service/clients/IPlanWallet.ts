import type { Types } from "mongoose";

/** Proof that a payment's money moved, written by the wallet in the same update as the balance. */
export interface IEnergyMarker {
  key: string;
  amountPaise: number;
  balanceAfterPaise: number;
  at: Date;
  settled?: boolean;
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
