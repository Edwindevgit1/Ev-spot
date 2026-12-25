import { ApiProperty } from "@nestjs/swagger";
import { type Role, ROLES } from "../../roles/roles.enum";
import { WalletTotalsDto, WalletTransactionDto } from "./wallet.dto";

export class LedgerAccountDto {
  @ApiProperty()
  id: string;

  @ApiProperty()
  name: string;

  @ApiProperty({ enum: ROLES })
  role: Role;
}

export class LedgerLineDto extends WalletTransactionDto {
  @ApiProperty({ type: LedgerAccountDto, nullable: true, description: "Whose wallet. Null when the account is gone" })
  user: LedgerAccountDto | null;
}

/** Every payment on the platform, a page at a time. */
export class LedgerDto {
  @ApiProperty({ type: WalletTotalsDto, description: "Over the whole platform, not just this page" })
  totals: WalletTotalsDto;

  @ApiProperty({ type: [LedgerLineDto] })
  transactions: LedgerLineDto[];

  @ApiProperty({ description: "How many transactions the filter matches" })
  totalCount: number;

  @ApiProperty({ type: String, nullable: true })
  nextCursor: string | null;
}

/** One account's money, for the admin. */
export class AccountMoneyDto {
  @ApiProperty()
  balancePaise: number;

  @ApiProperty({ type: WalletTotalsDto })
  totals: WalletTotalsDto;

  @ApiProperty({ type: [WalletTransactionDto] })
  transactions: WalletTransactionDto[];
}
