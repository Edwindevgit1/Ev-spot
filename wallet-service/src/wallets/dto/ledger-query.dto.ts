import { ApiPropertyOptional } from "@nestjs/swagger";
import { IsIn } from "class-validator";
import { ADMIN_MESSAGES } from "../../constants/messages";
import { Optional } from "../../utils/validators/optional.decorator";
import { MaxText } from "../../utils/validators/satisfies.validator";
import { WholeNumber } from "../../utils/validators/whole-number.decorator";
import { WALLET_TXN_TYPES, type WalletTxnType } from "../domain/wallet";

const INVALID = ADMIN_MESSAGES.LEDGER_FILTER_INVALID;

/** The admin payments ledger's query. Every field is optional. */
export class LedgerQueryDto {
  @ApiPropertyOptional({ enum: WALLET_TXN_TYPES })
  @IsIn(WALLET_TXN_TYPES, { message: INVALID })
  @Optional()
  type?: WalletTxnType;

  @ApiPropertyOptional({ enum: ["credit", "debit"] })
  @IsIn(["credit", "debit"], { message: INVALID })
  @Optional()
  direction?: "credit" | "debit";

  @ApiPropertyOptional({ type: "integer", minimum: 1, maximum: 100, default: 50, description: "The page size" })
  @WholeNumber(1, 100, INVALID)
  @Optional()
  limit?: number;

  @ApiPropertyOptional({ maxLength: 200, description: "The `nextCursor` from the previous page" })
  @MaxText(200)
  @Optional()
  cursor?: string;

  @ApiPropertyOptional({ type: "integer", minimum: 1, maximum: 100_000, description: "A page by number, 1 is the newest. Wins over `cursor`" })
  @WholeNumber(1, 100_000, INVALID)
  @Optional()
  page?: number;
}
