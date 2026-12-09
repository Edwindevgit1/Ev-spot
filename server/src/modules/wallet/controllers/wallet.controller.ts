import type { Request, Response } from "express";
import { WALLET_MESSAGES } from "../../../shared/constants/messages.js";
import { StatusCode } from "../../../shared/constants/statusCode.js";
import { catchAsync } from "../../../shared/utils/catchAsync.js";
import { ResponseHelper } from "../../../shared/utils/ResponseHelper.js";
import type { IWalletResponseDTO } from "../dtos/wallet.dto.js";
import { toTransactionDTO } from "../mappers/wallet.mapper.js";
import type { WalletService } from "../services/wallet.service.js";

export class WalletController {
  constructor(private _wallet: WalletService) {}

  get = catchAsync(async (req: Request, res: Response): Promise<void> => {
    const { wallet, transactions, refunds, totals } = await this._wallet.get(req.user!.userId);
    ResponseHelper.success<IWalletResponseDTO>(res, StatusCode.OK, WALLET_MESSAGES.FETCHED, {
      balancePaise: wallet.balancePaise,
      topUpEnabled: this._wallet.topUpEnabled,
      totals,
      transactions: transactions.map(toTransactionDTO),
      refunds: refunds.map(toTransactionDTO),
    });
  });

  /** A station owner's wallet: what they have earned from bookings, and what they pay plans from. */
  getOwner = catchAsync(async (req: Request, res: Response): Promise<void> => {
    const { wallet, transactions, refunds, totals } = await this._wallet.get(req.user!.userId);
    ResponseHelper.success<IWalletResponseDTO>(res, StatusCode.OK, WALLET_MESSAGES.FETCHED, {
      balancePaise: wallet.balancePaise,
      topUpEnabled: this._wallet.topUpEnabled,
      totals,
      transactions: transactions.map(toTransactionDTO),
      refunds: refunds.map(toTransactionDTO),
    });
  });

  topUp = catchAsync(async (req: Request, res: Response): Promise<void> => {
    const wallet = await this._wallet.topUp(req.user!.userId, (req.body as { amountRupees: number }).amountRupees);
    ResponseHelper.success<{ balancePaise: number }>(res, StatusCode.OK, WALLET_MESSAGES.TOPPED_UP, { balancePaise: wallet.balancePaise });
  });
}
