import type { IWalletTransactionDTO, WalletTotals } from "../../walletLink/wallet.types.js";
import type { Role } from "../../auth/models/user/user.model.js";

/** One transaction on the platform, with the account it belongs to. `user` is null if the account no longer exists. */
export interface IAdminLedgerEntryDTO extends IWalletTransactionDTO {
  user: { id: string; name: string; role: Role } | null;
}

export interface IAdminLedgerResponseDTO {
  /** Lifetime totals over every transaction on the platform, not just this page. */
  totals: WalletTotals;
  transactions: IAdminLedgerEntryDTO[];
  /** How many transactions match the filter, over every page. */
  totalCount: number;
  /** Pass as `cursor` for the next page. Null when this is the last page, and always null for a page asked for by number. */
  nextCursor: string | null;
}
