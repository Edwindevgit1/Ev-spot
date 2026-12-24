import { API_ROUTES } from "../../../constants/apiRoutes";
import api from "../../../services/api";
import type { ApiEnvelope } from "../../../types/auth.types";
import type { PaidResult, TopUpOrder } from "./razorpay";

export interface WalletTransaction {
  id: string;
  type: "topup" | "booking" | "refund" | "earning";
  direction: "credit" | "debit";
  amountPaise: number;
  balanceAfterPaise: number;
  note: string;
  /** The booking this money went to or came back from, when there is one. */
  bookingId?: string;
  createdAt: string;
}

export interface WalletTotals {
  /** Money in: top-ups and refunds together. */
  creditsPaise: number;
  /** Money out: what bookings took. */
  debitsPaise: number;
  topUpsPaise: number;
  refundsPaise: number;
  /** Money an owner was paid for bookings. */
  earningsPaise: number;
}

export interface WalletInfo {
  balancePaise: number;
  /** True while payments are simulated: money can be added with no payment. For real payments see getTopUpOptions. */
  topUpEnabled: boolean;
  /** Lifetime totals over every transaction. */
  totals: WalletTotals;
  /** The latest transactions, newest first. */
  transactions: WalletTransaction[];
  /** Every refund, newest first. */
  refunds: WalletTransaction[];
}

export const getWallet = async (): Promise<WalletInfo> => {
  const res = await api.get<ApiEnvelope<WalletInfo>>(API_ROUTES.WALLET);
  return res.data.data!;
};

/** A station owner's wallet: balance and earnings from bookings. */
export const getOwnerWallet = async (): Promise<WalletInfo> => {
  const res = await api.get<ApiEnvelope<WalletInfo>>(API_ROUTES.OWNER_WALLET);
  return res.data.data!;
};

/** Adds whole rupees to the wallet. Returns the new balance in paise. */
export const topUpWallet = async (amountRupees: number): Promise<number> => {
  const res = await api.post<ApiEnvelope<{ balancePaise: number }>>(API_ROUTES.WALLET_TOPUP, { amountRupees });
  return res.data.data!.balancePaise;
};

/** Owners add money the same way, for paying plans. Returns the new balance in paise. */
export const topUpOwnerWallet = async (amountRupees: number): Promise<number> => {
  const res = await api.post<ApiEnvelope<{ balancePaise: number }>>(API_ROUTES.OWNER_WALLET_TOPUP, { amountRupees });
  return res.data.data!.balancePaise;
};

export interface TopUpOptions {
  /** Whether money can be added through Razorpay. */
  enabled: boolean;
  /** Razorpay's test mode: test cards, no real money. */
  testMode: boolean;
}

export const getTopUpOptions = async (): Promise<TopUpOptions> => {
  const res = await api.get<ApiEnvelope<TopUpOptions>>(API_ROUTES.TOPUPS);
  return res.data.data!;
};

/** Opens a Razorpay order for the signed-in account's wallet. Nothing is paid yet. */
export const startTopUp = async (amountRupees: number): Promise<TopUpOrder> => {
  const res = await api.post<ApiEnvelope<TopUpOrder>>(API_ROUTES.TOPUPS, { amountRupees });
  return res.data.data!;
};

/** Reports a payment. True when the money is in the wallet, false when it follows in a few minutes. */
export const confirmTopUp = async (id: string, result: PaidResult): Promise<boolean> => {
  const res = await api.post<ApiEnvelope<{ credited: boolean }>>(API_ROUTES.topupConfirm(id), result);
  return res.data.data!.credited;
};
