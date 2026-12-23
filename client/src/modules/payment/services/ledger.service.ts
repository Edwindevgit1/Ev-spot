import { API_ROUTES } from "../../../constants/apiRoutes";
import api from "../../../services/api";
import type { ApiEnvelope } from "../../../types/auth.types";

/** The kinds of payment in the ledger. A driver's top-up, a booking or energy payment, a refund, an owner's earning, a plan payment. */
export type LedgerType = "topup" | "booking" | "refund" | "earning" | "subscription";

/** One payment on the platform, with the account it belongs to. `user` is null if that account no longer exists. */
export interface LedgerEntry {
  id: string;
  type: LedgerType;
  direction: "credit" | "debit";
  amountPaise: number;
  balanceAfterPaise: number;
  note: string;
  bookingId?: string;
  createdAt: string;
  user: { id: string; name: string; role: "user" | "owner" | "admin" } | null;
}

/** Lifetime totals over the whole platform, in paise. */
export interface LedgerTotals {
  creditsPaise: number;
  debitsPaise: number;
  topUpsPaise: number;
  refundsPaise: number;
  earningsPaise: number;
}

export interface LedgerPage {
  totals: LedgerTotals;
  transactions: LedgerEntry[];
  /** How many payments match the filter, over every page. */
  totalCount: number;
  /** Pass as `cursor` for the next page. Null on the last page. */
  nextCursor: string | null;
}

/** One page of the ledger, newest first. Admin only. Omit `type` to see every kind. `page` is 1-based (1 is the newest). `limit` is 1 to 100 (the server's default is 50). */
export const getPaymentLedger = async (params: { type?: LedgerType; cursor?: string; page?: number; limit?: number } = {}): Promise<LedgerPage> => {
  const res = await api.get<ApiEnvelope<LedgerPage>>(API_ROUTES.ADMIN.PAYMENTS_LEDGER, { params });
  return res.data.data!;
};
