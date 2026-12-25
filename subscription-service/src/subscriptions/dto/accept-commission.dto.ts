import { ApiProperty } from "@nestjs/swagger";
import { IsBoolean, Matches } from "class-validator";
import { SUBSCRIPTION_MESSAGES } from "../../constants/messages";
import { Strict } from "../../utils/validators/strict.decorator";

@Strict()
export class AcceptCommissionDto {
  @ApiProperty({ example: "0123456789abcdef01234567" })
  @Matches(/^[a-f\d]{24}$/i, { message: SUBSCRIPTION_MESSAGES.NOT_FOUND })
  subscriptionId: string;

  @ApiProperty({ description: "Only true activates the plan" })
  @IsBoolean({ message: SUBSCRIPTION_MESSAGES.AGREEMENT_REQUIRED })
  accept: boolean;
}
