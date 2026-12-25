import { ApiProperty } from "@nestjs/swagger";
import { Matches } from "class-validator";
import { SUBSCRIPTION_MESSAGES } from "../../constants/messages";
import { Strict } from "../../utils/validators/strict.decorator";

@Strict()
export class PayPlanDto {
  @ApiProperty({ description: "The pending selection, as the subscription service named it", pattern: "^[a-fA-F0-9]{24}$" })
  @Matches(/^[a-f\d]{24}$/i, { message: SUBSCRIPTION_MESSAGES.NOT_FOUND })
  subscriptionId: string;
}
