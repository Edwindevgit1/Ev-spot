import { ApiProperty } from "@nestjs/swagger";
import { IsInt, Max, Min } from "class-validator";
import { MAX_TOPUP_RUPEES, MIN_TOPUP_RUPEES } from "../../constants/limits";
import { WALLET_MESSAGES } from "../../constants/messages";
import { Strict } from "../../utils/validators/strict.decorator";

@Strict()
export class TopUpDto {
  @ApiProperty({ type: "integer", example: 250, minimum: MIN_TOPUP_RUPEES, maximum: MAX_TOPUP_RUPEES })
  @Max(MAX_TOPUP_RUPEES, { message: WALLET_MESSAGES.AMOUNT_INVALID })
  @Min(MIN_TOPUP_RUPEES, { message: WALLET_MESSAGES.AMOUNT_INVALID })
  @IsInt({ message: WALLET_MESSAGES.AMOUNT_INVALID })
  amountRupees: number;
}
