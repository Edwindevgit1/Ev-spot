import { WALLET_MESSAGES } from "../constants/messages";
import { StatusCode } from "../constants/statusCode";
import type { IWalletResponseDTO } from "../dtos/wallet.dto";
import type { IHttpRequest } from "../interfaces/common/IHttpRequest";
import { toTransactionDTO } from "../mappers/wallet.mapper";
import type { WalletService } from "../services/wallet/wallet.service";
import { ResponseHelper } from "../utils/ResponseHelper";

/** A driver's or a station owner's own wallet. Which of the two is decided by the route's role. */
export class WalletController {
  constructor(private _wallet: WalletService) {}

  get = async (req: IHttpRequest) => {
    const { wallet, transactions, refunds, totals } = await this._wallet.get(req.user!.userId);
    return ResponseHelper.success<IWalletResponseDTO>(StatusCode.OK, WALLET_MESSAGES.FETCHED, {
      balancePaise: wallet.balancePaise,
      topUpEnabled: this._wallet.topUpEnabled,
      totals,
      transactions: transactions.map(toTransactionDTO),
      refunds: refunds.map(toTransactionDTO),
    });
  };

  topUp = async (req: IHttpRequest) => {
    const wallet = await this._wallet.topUp(req.user!.userId, (req.body as { amountRupees: number }).amountRupees);
    return ResponseHelper.success<{ balancePaise: number }>(StatusCode.OK, WALLET_MESSAGES.TOPPED_UP, { balancePaise: wallet.balancePaise });
  };
}
