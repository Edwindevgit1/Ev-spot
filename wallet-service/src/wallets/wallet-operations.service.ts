import { Injectable } from "@nestjs/common";
import type { IRequestHold } from "./domain/wallet";
import { WalletRecordsRepository } from "./infrastructure/persistence/wallet-records.repository";
import { WalletRepository } from "./infrastructure/persistence/wallet.repository";
import { WalletService } from "./wallet.service";

export type WalletOperation = (...args: any[]) => Promise<unknown>;

/** Money and its state: the booking fee, energy payments, payouts, refunds and plan payments. */
const MONEY = [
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
  "topUpOnce",
] as const;
/** Read only. */
const READS = ["totalsByType", "listTransactions"] as const;

/**
 * What the other services may ask of the wallet: a fixed list, nothing else. Every operation that moves money is keyed, so
 * the caller can repeat it after a lost answer. The wallet's unkeyed pay, refund, earn and top-up are deliberately not
 * offered.
 */
@Injectable()
export class WalletOperationsService {
  private readonly operations: ReadonlyMap<string, WalletOperation>;

  constructor(
    private readonly walletService: WalletService,
    private readonly walletRepository: WalletRepository,
    private readonly walletRecordsRepository: WalletRecordsRepository,
  ) {
    this.operations = new Map<string, WalletOperation>([
      ...MONEY.map((name): [string, WalletOperation] => [name, (...args) => (this.walletService[name] as WalletOperation)(...args)]),
      ...READS.map((name): [string, WalletOperation] => [name, (...args) => (this.walletRepository[name] as WalletOperation)(...args)]),
      ["dueHolds", (cutoff: Date, now: Date) => this.dueHolds(cutoff, now)],
      // For the operator's report of what is still owed (booking-service `npm run obligations:report`).
      ["openHolds", () => this.walletRepository.openHolds()],
      // For the payment service's money reconciliation report.
      ["records.wallets", (after, limit, userId) => this.walletRecordsRepository.wallets(after, limit, userId)],
      ["records.lines", (after, limit, userId) => this.walletRecordsRepository.lines(after, limit, userId)],
      ["records.count", () => this.walletRecordsRepository.count()],
    ]);
  }

  find(name: string): WalletOperation | undefined {
    return this.operations.get(name);
  }

  private async dueHolds(cutoff: Date, now: Date): Promise<{ userId: unknown; requestHolds: IRequestHold[] }[]> {
    const due: { userId: unknown; requestHolds: IRequestHold[] }[] = [];
    for await (const w of this.walletService.dueHolds(cutoff, now)) due.push({ userId: w.userId, requestHolds: w.requestHolds ?? [] });
    return due;
  }
}

/** Records (also nested in an answer) as plain objects, with their ids and times kept as they are. */
export function plain(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(plain);
  if (value && typeof value === "object" && (Object.getPrototypeOf(value) === Object.prototype || Object.getPrototypeOf(value) === null)) {
    return Object.fromEntries(Object.entries(value).map(([k, v]) => [k, plain(v)]));
  }
  return value;
}
