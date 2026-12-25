import { ApiProperty, ApiPropertyOptional } from "@nestjs/swagger";
import { WALLET_TXN_TYPES, type WalletTxnType } from "../domain/wallet";

export class WalletTransactionDto {
  @ApiProperty()
  id: string;

  @ApiProperty({ enum: WALLET_TXN_TYPES })
  type: WalletTxnType;

  @ApiProperty({ enum: ["credit", "debit"] })
  direction: "credit" | "debit";

  @ApiProperty()
  amountPaise: number;

  @ApiProperty()
  balanceAfterPaise: number;

  @ApiProperty()
  note: string;

  @ApiPropertyOptional({ description: "The booking this money went to or came back from, when there is one" })
  bookingId?: string;

  @ApiProperty({ format: "date-time" })
  createdAt: string;
}

export class WalletTotalsDto {
  @ApiProperty({ description: "Money in: top-ups, refunds and earnings together" })
  creditsPaise: number;

  @ApiProperty({ description: "Money out: what bookings and plans took" })
  debitsPaise: number;

  @ApiProperty()
  topUpsPaise: number;

  @ApiProperty()
  refundsPaise: number;

  @ApiProperty({ description: "Money an owner was paid for bookings" })
  earningsPaise: number;
}

export class WalletDto {
  @ApiProperty()
  balancePaise: number;

  @ApiProperty({ description: "Can money be added with no payment behind it? Only while payments are simulated" })
  topUpEnabled: boolean;

  @ApiProperty({ type: WalletTotalsDto })
  totals: WalletTotalsDto;

  @ApiProperty({ type: [WalletTransactionDto], description: "The latest transactions, newest first" })
  transactions: WalletTransactionDto[];

  @ApiProperty({ type: [WalletTransactionDto], description: "Every refund, newest first" })
  refunds: WalletTransactionDto[];
}

export class BalanceDto {
  @ApiProperty()
  balancePaise: number;
}
