import mongoose from "mongoose";
import { ERROR_CODES } from "../../../shared/constants/errorCodes.js";
import { WALLET_MESSAGES } from "../../../shared/constants/messages.js";
import { StatusCode } from "../../../shared/constants/statusCode.js";
import { AppError } from "../../../shared/errors/AppError.js";
import type { IWallet, IWalletTransaction, WalletTxnType } from "../models/wallet.model.js";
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
