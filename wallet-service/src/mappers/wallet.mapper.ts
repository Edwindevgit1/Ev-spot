import type { IWalletTransaction } from "../models/wallet.model";
import type { IWalletTransactionDTO } from "../dtos/wallet.dto";

export const toTransactionDTO = (t: IWalletTransaction): IWalletTransactionDTO => ({
  id: t._id.toString(),
  type: t.type,
  direction: t.direction,
  amountPaise: t.amountPaise,
  balanceAfterPaise: t.balanceAfterPaise,
  note: t.note,
  ...(t.bookingId ? { bookingId: t.bookingId.toString() } : {}),
  createdAt: t.createdAt.toISOString(),
});
