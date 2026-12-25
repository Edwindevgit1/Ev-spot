import { ApiProperty } from "@nestjs/swagger";
import { IsInt, Max, Min } from "class-validator";
import { MAX_TOPUP_RUPEES, MIN_TOPUP_RUPEES } from "../../constants/limits";
import { TOP_UP_MESSAGES } from "../../constants/messages";
import { Strict } from "../../utils/validators/strict.decorator";

const message = TOP_UP_MESSAGES.AMOUNT_INVALID;

@Strict()
export class StartTopUpDto {
  @ApiProperty({ type: "integer", minimum: MIN_TOPUP_RUPEES, maximum: MAX_TOPUP_RUPEES })
  @Max(MAX_TOPUP_RUPEES, { message })
  @Min(MIN_TOPUP_RUPEES, { message })
  @IsInt({ message })
  amountRupees: number;
}
