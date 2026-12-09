export interface IWalletTransactionDTO {
  id: string;
  type: "topup" | "booking" | "refund" | "earning" | "subscription";
  direction: "credit" | "debit";
  amountPaise: number;
  balanceAfterPaise: number;
  note: string;
  /** The booking this money went to or came back from, when there is one. */
  bookingId?: string;
  createdAt: string;
}

export interface IWalletTotalsDTO {
  /** Money in: top-ups and refunds together. */
  creditsPaise: number;
  /** Money out: what bookings took. */
  debitsPaise: number;
  topUpsPaise: number;
  refundsPaise: number;
  /** Money an owner was paid for bookings. */
  earningsPaise: number;
}

export interface IWalletResponseDTO {
  balancePaise: number;
  topUpEnabled: boolean;
  totals: IWalletTotalsDTO;
  /** The latest transactions, newest first. */
  transactions: IWalletTransactionDTO[];
  /** Every refund, newest first. */
  refunds: IWalletTransactionDTO[];
}
