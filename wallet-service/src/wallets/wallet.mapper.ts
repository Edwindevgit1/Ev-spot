import type { IWallet, IWalletTransaction } from "./domain/wallet";
import type { WalletDto, WalletTotalsDto, WalletTransactionDto } from "./dto/wallet.dto";

export const toTransactionDto = (t: IWalletTransaction): WalletTransactionDto => ({
  id: t._id.toString(),
  type: t.type,
  direction: t.direction,
  amountPaise: t.amountPaise,
  balanceAfterPaise: t.balanceAfterPaise,
  note: t.note,
  ...(t.bookingId ? { bookingId: t.bookingId.toString() } : {}),
  createdAt: t.createdAt.toISOString(),
});

export interface WalletDetails {
  wallet: IWallet;
  transactions: IWalletTransaction[];
  refunds: IWalletTransaction[];
  totals: WalletTotalsDto;
}

export const toWalletDto = ({ wallet, transactions, refunds, totals }: WalletDetails, topUpEnabled: boolean): WalletDto => ({
  balancePaise: wallet.balancePaise,
  topUpEnabled,
  totals,
  transactions: transactions.map(toTransactionDto),
  refunds: refunds.map(toTransactionDto),
});
