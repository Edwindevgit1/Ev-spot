import { HttpStatus, Injectable } from "@nestjs/common";
import { ConfigService } from "@nestjs/config";
import type { ObjectId } from "bson";
import type { AllConfigType } from "../config/config.type";
import { ERROR_CODES } from "../constants/error-codes";
import { WALLET_MESSAGES } from "../constants/messages";
import { AppError } from "../utils/app-error";
import type { IEnergyMarker, IWallet, WalletTxnType } from "./domain/wallet";
import type { WalletTotalsDto } from "./dto/wallet.dto";
import { creditLineKey, debitLineKey } from "../constants/limits";
import { WalletRepository } from "./infrastructure/persistence/wallet.repository";
import type { WalletDetails } from "./wallet.mapper";

/** Totals over every transaction. Credits are everything that came in; debits are what bookings took out. */
export const totalsFrom = (byType: Record<WalletTxnType, number>): WalletTotalsDto => ({
  topUpsPaise: byType.topup,
  refundsPaise: byType.refund,
  earningsPaise: byType.earning,
  creditsPaise: byType.topup + byType.refund + byType.earning,
  debitsPaise: byType.booking + byType.subscription,
});

/** How many key entries the wallet keeps beyond those that must stay (held ones, and released ones without a refund line). */
const REQUEST_HOLDS_UNCHECKED = 200;

@Injectable()
export class WalletService {
  constructor(
    private readonly walletRepository: WalletRepository,
    private readonly configService: ConfigService<AllConfigType>,
  ) {}

  /** Test top-ups, with no payment behind them. Only while payments are simulated. Paid ones come from the payment service: topUpOnce. */
  get topUpEnabled(): boolean {
    return this.configService.getOrThrow("wallets.testTopUps", { infer: true });
  }

  async get(userId: string): Promise<WalletDetails> {
    const wallet = await this.walletRepository.ensure(userId);
    const [transactions, refunds, byType] = await Promise.all([this.walletRepository.listTransactions(userId), this.walletRepository.listRefunds(userId), this.walletRepository.totalsByType(userId)]);
    return { wallet, transactions, refunds, totals: totalsFrom(byType) };
  }

  async topUp(userId: string, rupees: number): Promise<IWallet> {
    if (!this.topUpEnabled) throw new AppError(WALLET_MESSAGES.TOPUP_UNAVAILABLE, HttpStatus.SERVICE_UNAVAILABLE, ERROR_CODES.INTERNAL);
    const amountPaise = rupees * 100;
    const wallet = await this.walletRepository.credit(userId, amountPaise);
    await this.walletRepository.record({ userId, type: "topup", direction: "credit", amountPaise, balanceAfterPaise: wallet.balancePaise, note: WALLET_MESSAGES.TOPUP_NOTE });
    return wallet;
  }

  /** Adds money that the payment provider collected, at most once for the payment's key. The payment service calls it, and repeats it after a lost answer. */
  async topUpOnce(userId: string, amountPaise: number, key: string): Promise<{ added: boolean; balancePaise: number }> {
    if (!Number.isSafeInteger(amountPaise) || amountPaise <= 0 || !key) throw new AppError(WALLET_MESSAGES.AMOUNT_INVALID, HttpStatus.BAD_REQUEST, ERROR_CODES.VALIDATION);
    const credited = await this.walletRepository.creditOnce({ userId, type: "topup", amountPaise, note: WALLET_MESSAGES.TOPUP_NOTE, requestKey: key });
    if (!credited) throw new AppError(WALLET_MESSAGES.TOPUP_KEY_USED, HttpStatus.CONFLICT, ERROR_CODES.VALIDATION);
    return { added: credited.added, balancePaise: credited.balanceAfterPaise };
  }

  /** Takes money for a booking. Refuses, and takes nothing, when the balance is short. */
  async pay(userId: string, amountPaise: number, bookingId: ObjectId | undefined, note: string = WALLET_MESSAGES.BOOKING_PAID_NOTE): Promise<string> {
    const wallet = await this.walletRepository.debit(userId, amountPaise);
    if (!wallet) throw new AppError(WALLET_MESSAGES.INSUFFICIENT, HttpStatus.BAD_REQUEST, ERROR_CODES.INSUFFICIENT_BALANCE);
    return await this.walletRepository.record({ userId, type: "booking", direction: "debit", amountPaise, balanceAfterPaise: wallet.balancePaise, note, bookingId });
  }

  /**
   * Takes the booking fee for an idempotency key, at most once however often it is called and however many workers are
   * running it, even across crashes: the fee and the key's state are written in one atomic update, fenced by `gen` (the
   * request's generation). `paid` carries the history line's id; `settled` means a booking already holds the fee; `fenced`
   * means a newer worker owns the key, so this one is stale and must stop. Refuses (taking nothing) when the balance is short.
   */
  async payForRequest(
    userId: string,
    amountPaise: number,
    bookingId: ObjectId,
    key: string,
    gen: number,
  ): Promise<{ status: "paid"; transactionId: string; cycle: number } | { status: "settled" | "fenced" }> {
    const held = await this.walletRepository.holdForRequest(userId, amountPaise, key, gen, bookingId);
    if (held.status === "held") await this.repairHoldHistory(userId, amountPaise).catch(() => undefined);
    if (held.status === "insufficient") throw new AppError(WALLET_MESSAGES.INSUFFICIENT, HttpStatus.BAD_REQUEST, ERROR_CODES.INSUFFICIENT_BALANCE);
    if (held.status === "settled" || held.status === "fenced") return { status: held.status };
    // The history line comes after the money moved. If an earlier attempt crashed in between, this attempt writes it.
    const balanceAfterPaise = held.wallet?.balancePaise ?? (await this.walletRepository.balanceOf(userId));
    const cycle = (await this.walletRepository.holdEntry(userId, key))?.cycle ?? 0;
    const transactionId = await this.walletRepository.recordOnce({
      userId,
      type: "booking",
      direction: "debit",
      amountPaise,
      balanceAfterPaise,
      note: WALLET_MESSAGES.BOOKING_PAID_NOTE,
      bookingId,
      requestKey: `${key}#${cycle}`,
    });
    return { status: "paid", transactionId, cycle };
  }

  /** Gives the fee for this key back, at most once, and only for the generation that holds it. False (nothing changed) when this worker is not the holder. */
  async refundForRequest(userId: string, amountPaise: number, bookingId: ObjectId, key: string, gen: number): Promise<boolean> {
    const wallet = await this.walletRepository.releaseForRequest(userId, amountPaise, key, gen);
    if (!wallet) return false;
    const cycle = (await this.walletRepository.holdEntry(userId, key))?.cycle ?? 0;
    await this.walletRepository.recordOnce({
      userId,
      type: "refund",
      direction: "credit",
      amountPaise,
      balanceAfterPaise: wallet.balancePaise,
      note: WALLET_MESSAGES.BOOKING_REFUND_NOTE,
      bookingId,
      requestKey: `${key}#${cycle}`,
    });
    return true;
  }

  /**
   * Gives the booking fee back for a booking that is being rejected or cancelled. `refunded`: this call returned it (and
   * wrote the history line). `already`: it was given back before, so nothing moves. `untracked`: the key has no entry (older
   * bookings), so the caller refunds the usual way.
   */
  async refundBookingFee(
    userId: string,
    amountPaise: number,
    bookingId: ObjectId,
    key: string,
    cycle: number,
    note: string,
  ): Promise<{ status: "refunded"; transactionId: string } | { status: "already" | "untracked" }> {
    const wallet = await this.walletRepository.releaseForBooking(userId, amountPaise, key, cycle);
    const entry = await this.walletRepository.holdEntry(userId, key);
    if (!wallet) {
      // Not flipped: either given back already, or an older server dropped this key's entry. It dropped a released one only once
      // its refund line existed, so a line for this exact cycle means it is back. With neither, the fee is credited together with a
      // released entry in one atomic update, so a repeat of this call (after a crash, or from another path) cannot credit it again.
      if (entry && (entry.cycle ?? 0) >= cycle) return { status: "already" };
      if (await this.walletRepository.refundLineExists(userId, `${key}#${cycle}`)) return { status: "already" };
      const credited = await this.walletRepository.creditUntracked(userId, amountPaise, key, cycle);
      if (!credited) return { status: "already" };
      const transactionId = await this.walletRepository.recordOnce({
        userId,
        type: "refund",
        direction: "credit",
        amountPaise,
        balanceAfterPaise: credited.balancePaise,
        note,
        bookingId,
        requestKey: `${key}#${cycle}`,
      });
      return { status: "refunded", transactionId };
    }
    const transactionId = await this.walletRepository.recordOnce({
      userId,
      type: "refund",
      direction: "credit",
      amountPaise,
      balanceAfterPaise: wallet.balancePaise,
      note,
      bookingId,
      requestKey: `${key}#${entry?.cycle ?? 0}`,
    });
    return { status: "refunded", transactionId };
  }

  /** Fees the reconciler has to look at (see WalletRepository.dueHolds). */
  dueHolds(cutoff: Date, now: Date) {
    return this.walletRepository.dueHolds(cutoff, now);
  }

  /** The debit line of a fee, written if a crash left it out: a no-op when it is there. */
  async recordFeeTaken(userId: string, amountPaise: number, key: string, cycle: number, bookingId?: ObjectId): Promise<void> {
    await this.walletRepository.recordOnce({
      userId,
      type: "booking",
      direction: "debit",
      amountPaise,
      balanceAfterPaise: await this.walletRepository.balanceOf(userId),
      note: WALLET_MESSAGES.BOOKING_PAID_NOTE,
      ...(bookingId ? { bookingId } : {}),
      requestKey: `${key}#${cycle}`,
    });
  }

  adoptHold(userId: string, key: string, gen: number): Promise<boolean> {
    return this.walletRepository.adoptHold(userId, key, gen);
  }

  /** Gives an abandoned fee back, once. The caller has already made sure no booking exists or can be made for it. */
  async releaseAbandonedHold(userId: string, amountPaise: number, key: string, gen: number): Promise<boolean> {
    return (await this.walletRepository.releaseAbandonedHold(userId, amountPaise, key, gen)) !== null;
  }

  /** The history of an abandoned fee that was given back: its debit line if missing, and its refund line. */
  async writeAbandonedLines(userId: string, amountPaise: number, key: string, cycle: number, bookingId?: ObjectId): Promise<void> {
    await this.recordFeeTaken(userId, amountPaise, key, cycle, bookingId);
    await this.walletRepository.recordOnce({
      userId,
      type: "refund",
      direction: "credit",
      amountPaise,
      balanceAfterPaise: await this.walletRepository.balanceOf(userId),
      note: WALLET_MESSAGES.BOOKING_REFUND_NOTE,
      ...(bookingId ? { bookingId } : {}),
      requestKey: `${key}#${cycle}`,
    });
    await this.walletRepository.clearHoldWork(userId, key);
  }

  deferHold(userId: string, key: string, attempts: number, retryAt: Date, reason: string): Promise<void> {
    return this.walletRepository.deferHold(userId, key, attempts, retryAt, reason);
  }

  /**
   * Writes the refund line a crash left out: a fee can be back in the wallet (credited in the same atomic update that released
   * its entry) with the process gone before the line. Only entries beyond the newest 200 are looked at, so a request that is
   * still running writes its own, and each only until its line is known to be there. No entry is ever removed. Safe to run at
   * any time and from any number of workers.
   */
  async repairHoldHistory(userId: string, amountPaise: number): Promise<void> {
    const entries = await this.walletRepository.holdEntries(userId);
    for (const e of entries.slice(0, -REQUEST_HOLDS_UNCHECKED)) {
      if (e.state !== "released" || e.owesLines || e.lined) continue;
      const requestKey = `${e.key}#${e.cycle ?? 0}`;
      if (!(await this.walletRepository.refundLineExists(userId, requestKey))) {
        await this.walletRepository.recordOnce({
          userId,
          type: "refund",
          direction: "credit",
          amountPaise,
          balanceAfterPaise: await this.walletRepository.balanceOf(userId),
          note: WALLET_MESSAGES.BOOKING_REFUND_NOTE,
          requestKey,
        });
      }
      await this.walletRepository.markHoldLined(userId, e.key, e.cycle ?? 0);
    }
  }

  /**
   * True only when the fee that funded THIS booking (its key and cycle) is definitively back in the wallet:
   *  - the entry for the key is in a newer cycle (a fee can only be taken again after it was given back), or
   *  - it is this cycle and released, or
   *  - the entry is gone (an older server dropped it) but the history has the refund line for this exact cycle.
   * Anything else, including a missing entry with no refund line, is NOT proof: the booking is treated as funded.
   */
  async isFeeReleased(userId: string, key: string, cycle: number): Promise<boolean> {
    const entry = await this.walletRepository.holdEntry(userId, key);
    if (entry) {
      const current = entry.cycle ?? 0;
      if (current > cycle) return true;
      return current === cycle && entry.state === "released";
    }
    return await this.walletRepository.refundLineExists(userId, `${key}#${cycle}`);
  }

  /** The booking is saved and holds the fee. False when this worker no longer holds it (it is stale). */
  async settleRequest(userId: string, key: string, gen: number): Promise<boolean> {
    return await this.walletRepository.settleRequest(userId, key, gen);
  }

  /** The state the wallet records for this key, whoever wrote it. */
  async requestHoldState(userId: string, key: string): Promise<{ gen: number; state: "held" | "released" | "settled" } | null> {
    return await this.walletRepository.holdEntry(userId, key);
  }

  /**
   * Takes an energy payment for `key`, at most once however often it is called (see WalletRepository.debitEnergyOnce). The
   * marker is the only proof the money moved (a separately written history line is not). It is never dropped while the payment is
   * unresolved: see settleEnergyMarker.
   */
  async debitEnergyOnce(
    userId: string,
    amountPaise: number,
    key: string,
    now: Date = new Date(),
    gen = 1,
    seen?: number,
  ): Promise<{ status: "debited" | "already"; marker: IEnergyMarker } | { status: "insufficient" } | { status: "fenced" }> {
    return await this.walletRepository.debitEnergyOnce(userId, amountPaise, key, now, gen, seen);
  }

  /** Before a claim is released: attempts of generation `gen` or older may no longer debit. False when the money already moved. */
  async fenceEnergyDebit(userId: string, key: string, gen: number): Promise<boolean> {
    return await this.walletRepository.fenceEnergyDebit(userId, key, gen);
  }

  /** Note this before reading what a session owes, and pass it to the write (see IWallet.markerFloor). */
  async markerSeq(userId: string): Promise<number> {
    return await this.walletRepository.markerSeq(userId);
  }

  /** True when the energy payment for `key` has taken the driver's money, which only its atomic marker proves. */
  async energyDebitExists(userId: string, key: string): Promise<boolean> {
    return !!(await this.walletRepository.energyMarker(userId, key));
  }

  /** The payment or payout for `key` is finished: its marker may now be dropped once it is old. */
  async settleEnergyMarker(userId: string, key: string): Promise<void> {
    await this.walletRepository.settleEnergyMarker(userId, key);
  }

  /** Writes the driver's history line for an energy payment, once. Returns its id, also when the line was already there. */
  async recordEnergyDebit(userId: string, marker: IEnergyMarker, key: string, note: string, bookingId?: ObjectId): Promise<string> {
    return await this.walletRepository.recordOnce({
      userId,
      type: "booking",
      direction: "debit",
      amountPaise: marker.amountPaise,
      balanceAfterPaise: marker.balanceAfterPaise,
      note,
      bookingId,
      requestKey: debitLineKey(key),
    });
  }

  /** Credits an owner's payout for `key`, at most once however often it is called. */
  async creditEnergyOnce(
    ownerId: string,
    amountPaise: number,
    key: string,
    now: Date = new Date(),
    seen?: number,
  ): Promise<{ status: "credited" | "already"; marker: IEnergyMarker } | { status: "stale" }> {
    return await this.walletRepository.creditEnergyOnce(ownerId, amountPaise, creditLineKey(key), now, seen);
  }

  /** Writes the owner's history line for a payout, once. Returns its id, also when the line was already there. */
  async recordEnergyCredit(ownerId: string, marker: IEnergyMarker, key: string, note: string, bookingId?: ObjectId): Promise<string> {
    return await this.walletRepository.recordOnce({
      userId: ownerId,
      type: "earning",
      direction: "credit",
      amountPaise: marker.amountPaise,
      balanceAfterPaise: marker.balanceAfterPaise,
      note,
      bookingId,
      requestKey: creditLineKey(key),
    });
  }

  /**
   * Credits a refund for `key`, at most once however often it is called and from however many workers: the credit and its
   * marker are one atomic wallet update, and the history line is written once from the marker, so a crash between them is
   * finished by the next call. Settle the marker (settleEnergyMarker) only after the caller has durably recorded it as done.
   */
  async refundOnce(userId: string, amountPaise: number, key: string, bookingId: ObjectId | undefined, note: string, seen?: number): Promise<string | null> {
    const credit = await this.walletRepository.creditEnergyOnce(userId, amountPaise, key, new Date(), seen);
    // Too old to be trusted: what it read as owed has since been settled. Nothing moved and there is nothing to write.
    if (credit.status === "stale") return null;
    const { marker } = credit;
    return await this.walletRepository.recordOnce({
      userId,
      type: "refund",
      direction: "credit",
      amountPaise: marker.amountPaise,
      balanceAfterPaise: marker.balanceAfterPaise,
      note,
      bookingId,
      requestKey: key,
    });
  }

  /**
   * Takes money for a subscription plan, at most once for this payment's key: the debit and its marker are one atomic update,
   * as for an energy payment (see debitEnergyOnce).
   */
  async debitPlanOnce(userId: string, amountPaise: number, key: string, seen: number) {
    return await this.walletRepository.debitEnergyOnce(userId, amountPaise, key, new Date(), 1, seen);
  }

  /** Writes the history line of a plan debit, once. */
  async recordPlanDebit(userId: string, marker: IEnergyMarker, key: string, note: string): Promise<string> {
    return await this.walletRepository.recordOnce({
      userId,
      type: "subscription",
      direction: "debit",
      amountPaise: marker.amountPaise,
      balanceAfterPaise: marker.balanceAfterPaise,
      note,
      requestKey: debitLineKey(key),
    });
  }

  /** What the wallet holds now. For a first answer only: a debit checks the balance itself. */
  async balanceOf(userId: string): Promise<number> {
    return await this.walletRepository.balanceOf(userId);
  }

  /** True when no attempt of generation `gen` or older may ever debit for `key` (see fenceEnergyDebit). */
  async debitBlocked(userId: string, key: string, gen: number): Promise<boolean> {
    return await this.walletRepository.energyDebitFenced(userId, key, gen);
  }

  /** True when the debit for `key` has taken the money. */
  async debitTaken(userId: string, key: string): Promise<boolean> {
    return !!(await this.walletRepository.energyMarker(userId, key));
  }

  /** Gives money back for a booking that was cancelled or could not be saved, or for a plan payment that could not be completed. */
  async refund(userId: string, amountPaise: number, bookingId: ObjectId | undefined, note: string = WALLET_MESSAGES.BOOKING_REFUND_NOTE): Promise<string> {
    const wallet = await this.walletRepository.credit(userId, amountPaise);
    return await this.walletRepository.record({ userId, type: "refund", direction: "credit", amountPaise, balanceAfterPaise: wallet.balancePaise, note, bookingId });
  }

  /** Pays a station owner for a booking: the booking fee, and the energy that was used. */
  async earn(ownerId: string, amountPaise: number, bookingId: ObjectId | undefined, note: string = WALLET_MESSAGES.EARNING_NOTE): Promise<string> {
    const wallet = await this.walletRepository.credit(ownerId, amountPaise);
    return await this.walletRepository.record({ userId: ownerId, type: "earning", direction: "credit", amountPaise, balanceAfterPaise: wallet.balancePaise, note, bookingId });
  }
}
