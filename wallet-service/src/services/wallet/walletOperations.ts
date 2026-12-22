/*
 * What the other services may ask of the wallet: a fixed list, nothing else. Every operation that moves money is keyed, so
 * the caller can repeat it after a lost answer. The wallet's unkeyed pay, refund, earn and top-up are deliberately not
 * offered.
 */
import mongoose from "mongoose";
import { type IRequestHold, type IWallet, Wallet } from "../../models/wallet.model";
import type { WalletRepository } from "../../repositories/wallet.repository";
import type { WalletService } from "./wallet.service";

export type WalletOperation = (...args: any[]) => Promise<unknown>;

export function walletOperations(wallet: WalletService, repository: WalletRepository): ReadonlyMap<string, WalletOperation> {
  /** Money and its state: the booking fee, energy payments, payouts, refunds and plan payments. */
  const service = [
    "payForRequest",
    "refundForRequest",
    "refundBookingFee",
    "recordFeeTaken",
    "adoptHold",
    "releaseAbandonedHold",
    "writeAbandonedLines",
    "deferHold",
    "isFeeReleased",
    "settleRequest",
    "requestHoldState",
    "debitEnergyOnce",
    "fenceEnergyDebit",
    "markerSeq",
    "energyDebitExists",
    "settleEnergyMarker",
    "recordEnergyDebit",
    "creditEnergyOnce",
    "recordEnergyCredit",
    "refundOnce",
    "balanceOf",
    "debitTaken",
    "debitBlocked",
    "debitPlanOnce",
    "recordPlanDebit",
  ] as const;
  /** Read only: the server's admin pages. */
  const reads = ["listLedger", "listLedgerPage", "countLedger", "platformTotalsByType", "totalsByType", "listTransactions"] as const;

  return new Map<string, WalletOperation>([
    ...service.map((name): [string, WalletOperation] => [name, (...args) => (wallet[name] as WalletOperation).apply(wallet, args)]),
    ...reads.map((name): [string, WalletOperation] => [name, (...args) => (repository[name] as WalletOperation).apply(repository, args)]),
    [
      "dueHolds",
      async (cutoff: Date, now: Date) => {
        const due: { userId: unknown; requestHolds: IRequestHold[] }[] = [];
        for await (const w of wallet.dueHolds(cutoff, now) as AsyncIterable<IWallet>) due.push({ userId: w.userId, requestHolds: w.requestHolds ?? [] });
        return due;
      },
    ],
    // For the operator's report of what is still owed (booking-service `npm run obligations:report`).
    ["openHolds", async () => await Wallet.find({ requestHolds: { $elemMatch: { $or: [{ state: "held" }, { owesLines: true }] } } }, { userId: 1, requestHolds: 1 }).lean()],
  ]);
}

/** Documents (also nested in an answer) as plain objects, with their ids and times kept as they are. */
export function plain(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(plain);
  if (value instanceof mongoose.Document) return plain(value.toObject());
  if (value && typeof value === "object" && (Object.getPrototypeOf(value) === Object.prototype || Object.getPrototypeOf(value) === null)) {
    return Object.fromEntries(Object.entries(value).map(([k, v]) => [k, plain(v)]));
  }
  return value;
}
