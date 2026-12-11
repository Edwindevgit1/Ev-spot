import mongoose from "mongoose";
import { ERROR_CODES } from "../../../shared/constants/errorCodes.js";
import { WALLET_MESSAGES } from "../../../shared/constants/messages.js";
import { StatusCode } from "../../../shared/constants/statusCode.js";
import { AppError } from "../../../shared/errors/AppError.js";
import type { IEnergyMarker, IWallet, IWalletTransaction, WalletTxnType } from "../models/wallet.model.js";
import { creditLineKey, debitLineKey } from "../../payment/energyPayment.constants.js";
import type { WalletRepository } from "../repositories/wallet.repository.js";

export interface WalletTotals {
  topUpsPaise: number;
  refundsPaise: number;
  /** Money an owner was paid for bookings. */
  earningsPaise: number;
  creditsPaise: number;
  debitsPaise: number;
}

/** Totals over every transaction. Credits are everything that came in; debits are what bookings took out. */
export const totalsFrom = (byType: Record<WalletTxnType, number>): WalletTotals => ({
  topUpsPaise: byType.topup,
  refundsPaise: byType.refund,
  earningsPaise: byType.earning,
  creditsPaise: byType.topup + byType.refund + byType.earning,
  debitsPaise: byType.booking + byType.subscription,
});

/** How many key entries the wallet keeps beyond those that must stay (held ones, and released ones without a refund line). */
const REQUEST_HOLDS_KEPT = 200;

export class WalletService {
  constructor(
    private _wallet: WalletRepository,
    /** Adding money is a test top-up for now (no payment gateway). Off in production. */
    private _topUpEnabled: boolean,
  ) {}

  get topUpEnabled(): boolean {
    return this._topUpEnabled;
  }

  async get(userId: string): Promise<{ wallet: IWallet; transactions: IWalletTransaction[]; refunds: IWalletTransaction[]; totals: WalletTotals }> {
    const wallet = await this._wallet.ensure(userId);
    const [transactions, refunds, byType] = await Promise.all([this._wallet.listTransactions(userId), this._wallet.listRefunds(userId), this._wallet.totalsByType(userId)]);
    return { wallet, transactions, refunds, totals: totalsFrom(byType) };
  }

  async topUp(userId: string, rupees: number): Promise<IWallet> {
    if (!this._topUpEnabled) throw new AppError(WALLET_MESSAGES.TOPUP_UNAVAILABLE, StatusCode.SERVICE_UNAVAILABLE, ERROR_CODES.INTERNAL);
    const amountPaise = rupees * 100;
    const wallet = await this._wallet.credit(userId, amountPaise);
    await this._wallet.record({ userId, type: "topup", direction: "credit", amountPaise, balanceAfterPaise: wallet.balancePaise, note: WALLET_MESSAGES.TOPUP_NOTE });
    return wallet;
  }

  /** Takes money for a booking. Refuses, and takes nothing, when the balance is short. */
  async pay(userId: string, amountPaise: number, bookingId: mongoose.Types.ObjectId | undefined, note: string = WALLET_MESSAGES.BOOKING_PAID_NOTE): Promise<string> {
    const wallet = await this._wallet.debit(userId, amountPaise);
    if (!wallet) throw new AppError(WALLET_MESSAGES.INSUFFICIENT, StatusCode.BAD_REQUEST, ERROR_CODES.INSUFFICIENT_BALANCE);
    return await this._wallet.record({ userId, type: "booking", direction: "debit", amountPaise, balanceAfterPaise: wallet.balancePaise, note, bookingId });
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
    bookingId: mongoose.Types.ObjectId,
    key: string,
    gen: number,
  ): Promise<{ status: "paid"; transactionId: string; cycle: number } | { status: "settled" | "fenced" }> {
    const held = await this._wallet.holdForRequest(userId, amountPaise, key, gen);
    if (held.status === "held") await this.pruneHolds(userId, amountPaise).catch(() => undefined);
    if (held.status === "insufficient") throw new AppError(WALLET_MESSAGES.INSUFFICIENT, StatusCode.BAD_REQUEST, ERROR_CODES.INSUFFICIENT_BALANCE);
    if (held.status === "settled" || held.status === "fenced") return { status: held.status };
    // The history line comes after the money moved. If an earlier attempt crashed in between, this attempt writes it.
    const balanceAfterPaise = held.wallet?.balancePaise ?? (await this._wallet.balanceOf(userId));
    const cycle = (await this._wallet.holdEntry(userId, key))?.cycle ?? 0;
    const transactionId = await this._wallet.recordOnce({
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
  async refundForRequest(userId: string, amountPaise: number, bookingId: mongoose.Types.ObjectId, key: string, gen: number): Promise<boolean> {
    const wallet = await this._wallet.releaseForRequest(userId, amountPaise, key, gen);
    if (!wallet) return false;
    const cycle = (await this._wallet.holdEntry(userId, key))?.cycle ?? 0;
    await this._wallet.recordOnce({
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
    bookingId: mongoose.Types.ObjectId,
    key: string,
    cycle: number,
    note: string,
  ): Promise<{ status: "refunded"; transactionId: string } | { status: "already" | "untracked" }> {
    const wallet = await this._wallet.releaseForBooking(userId, amountPaise, key, cycle);
    const entry = await this._wallet.holdEntry(userId, key);
    if (!wallet) {
      // Not flipped: either given back already, or this key's entry was pruned. A pruned entry only ever goes once its refund
      // line exists, so a line for this exact cycle means it is back. With neither, the fee is credited together with a
      // released entry in one atomic update, so a repeat of this call (after a crash, or from another path) cannot credit it again.
      if (entry && (entry.cycle ?? 0) >= cycle) return { status: "already" };
      if (await this._wallet.refundLineExists(userId, `${key}#${cycle}`)) return { status: "already" };
      const credited = await this._wallet.creditUntracked(userId, amountPaise, key, cycle);
      if (!credited) return { status: "already" };
      const transactionId = await this._wallet.recordOnce({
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
    const transactionId = await this._wallet.recordOnce({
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

  /**
   * Keeps the wallet's key entries to about the newest 200 without ever dropping evidence of a refund. Only entries beyond
   * the newest 200 are looked at. A settled one goes. A released one goes only once its refund line is in the history; if the
   * line is missing (the process died between the credit and the line) it is written first, since the entry was released in
   * the same atomic update as the credit. A held one never goes. Safe to run at any time and from any number of workers.
   */
  async pruneHolds(userId: string, amountPaise: number): Promise<void> {
    const entries = await this._wallet.holdEntries(userId);
    if (entries.length <= REQUEST_HOLDS_KEPT) return;
    const drop: { key: string; state: "settled" | "released"; cycle?: number }[] = [];
    for (const e of entries.slice(0, entries.length - REQUEST_HOLDS_KEPT)) {
      if (e.state === "settled") drop.push({ key: e.key, state: "settled", cycle: e.cycle ?? 0 });
      else if (e.state === "released") {
        const requestKey = `${e.key}#${e.cycle ?? 0}`;
        if (!(await this._wallet.refundLineExists(userId, requestKey))) {
          await this._wallet.recordOnce({
            userId,
            type: "refund",
            direction: "credit",
            amountPaise,
            balanceAfterPaise: await this._wallet.balanceOf(userId),
            note: WALLET_MESSAGES.BOOKING_REFUND_NOTE,
            requestKey,
          });
        }
        drop.push({ key: e.key, state: "released", cycle: e.cycle ?? 0 });
      }
    }
    await this._wallet.dropHolds(userId, drop);
  }

  /**
   * True only when the fee that funded THIS booking (its key and cycle) is definitively back in the wallet:
   *  - the entry for the key is in a newer cycle (a fee can only be taken again after it was given back), or
   *  - it is this cycle and released, or
   *  - the entry is gone (the wallet keeps the last 200) but the history has the refund line for this exact cycle.
   * Anything else, including a missing entry with no refund line, is NOT proof: the booking is treated as funded.
   */
  async isFeeReleased(userId: string, key: string, cycle: number): Promise<boolean> {
    const entry = await this._wallet.holdEntry(userId, key);
    if (entry) {
      const current = entry.cycle ?? 0;
      if (current > cycle) return true;
      return current === cycle && entry.state === "released";
    }
    return await this._wallet.refundLineExists(userId, `${key}#${cycle}`);
  }

  /** The booking is saved and holds the fee. False when this worker no longer holds it (it is stale). */
  async settleRequest(userId: string, key: string, gen: number): Promise<boolean> {
    return await this._wallet.settleRequest(userId, key, gen);
  }

  /** The state the wallet records for this key, whoever wrote it. */
  async requestHoldState(userId: string, key: string): Promise<{ gen: number; state: "held" | "released" | "settled" } | null> {
    return await this._wallet.holdEntry(userId, key);
  }

  /**
   * Takes an energy payment for `key`, at most once however often it is called (see WalletRepository.debitEnergyOnce). The
   * marker is the only proof the money moved (a separately written history line is not). It is never dropped while the payment is
   * unresolved: see settleEnergyMarker.
   */
  async debitEnergyOnce(userId: string, amountPaise: number, key: string, now: Date = new Date()): Promise<{ status: "debited" | "already"; marker: IEnergyMarker } | { status: "insufficient" }> {
    return await this._wallet.debitEnergyOnce(userId, amountPaise, key, now);
  }

  /** True when the energy payment for `key` has taken the driver's money, which only its atomic marker proves. */
  async energyDebitExists(userId: string, key: string): Promise<boolean> {
    return !!(await this._wallet.energyMarker(userId, key));
  }

  /** The payment or payout for `key` is finished: its marker may now be dropped once it is old. */
  async settleEnergyMarker(userId: string, key: string): Promise<void> {
    await this._wallet.settleEnergyMarker(userId, key);
  }

  /** Writes the driver's history line for an energy payment, once. Returns its id, also when the line was already there. */
  async recordEnergyDebit(userId: string, marker: IEnergyMarker, key: string, note: string, bookingId?: mongoose.Types.ObjectId): Promise<string> {
    return await this._wallet.recordOnce({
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
  async creditEnergyOnce(ownerId: string, amountPaise: number, key: string, now: Date = new Date()): Promise<{ status: "credited" | "already"; marker: IEnergyMarker }> {
    return await this._wallet.creditEnergyOnce(ownerId, amountPaise, creditLineKey(key), now);
  }

  /** Writes the owner's history line for a payout, once. Returns its id, also when the line was already there. */
  async recordEnergyCredit(ownerId: string, marker: IEnergyMarker, key: string, note: string, bookingId?: mongoose.Types.ObjectId): Promise<string> {
    return await this._wallet.recordOnce({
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

  /** Takes money for a subscription plan. Refuses, and takes nothing, when the balance is short. */
  async spend(userId: string, amountPaise: number, note: string): Promise<string> {
    const wallet = await this._wallet.debit(userId, amountPaise);
    if (!wallet) throw new AppError(WALLET_MESSAGES.INSUFFICIENT, StatusCode.BAD_REQUEST, ERROR_CODES.INSUFFICIENT_BALANCE);
    return await this._wallet.record({ userId, type: "subscription", direction: "debit", amountPaise, balanceAfterPaise: wallet.balancePaise, note });
  }

  /** Gives money back for a booking that was cancelled or could not be saved, or for a plan payment that could not be completed. */
  async refund(userId: string, amountPaise: number, bookingId: mongoose.Types.ObjectId | undefined, note: string = WALLET_MESSAGES.BOOKING_REFUND_NOTE): Promise<string> {
    const wallet = await this._wallet.credit(userId, amountPaise);
    return await this._wallet.record({ userId, type: "refund", direction: "credit", amountPaise, balanceAfterPaise: wallet.balancePaise, note, bookingId });
  }

  /** Pays a station owner for a booking: the booking fee, and the energy that was used. */
  async earn(ownerId: string, amountPaise: number, bookingId: mongoose.Types.ObjectId | undefined, note: string = WALLET_MESSAGES.EARNING_NOTE): Promise<string> {
    const wallet = await this._wallet.credit(ownerId, amountPaise);
    return await this._wallet.record({ userId: ownerId, type: "earning", direction: "credit", amountPaise, balanceAfterPaise: wallet.balancePaise, note, bookingId });
  }
}
