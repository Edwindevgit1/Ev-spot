import { ApiProperty } from "@nestjs/swagger";
import { Matches } from "class-validator";
import { SUBSCRIPTION_MESSAGES } from "../../constants/messages";

/** `:id` in an address. */
export class PaymentParamDto {
  @ApiProperty({ pattern: "^[a-fA-F0-9]{24}$" })
  @Matches(/^[a-f\d]{24}$/i, { message: SUBSCRIPTION_MESSAGES.NOT_FOUND })
  id: string;
}
