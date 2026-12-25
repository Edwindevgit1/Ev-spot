import { ApiProperty } from "@nestjs/swagger";
import { Matches } from "class-validator";
import { TOP_UP_MESSAGES } from "../../constants/messages";

/** `:id` in an address. */
export class TopUpParamDto {
  @ApiProperty({ pattern: "^[a-fA-F0-9]{24}$" })
  @Matches(/^[a-f\d]{24}$/i, { message: TOP_UP_MESSAGES.NOT_FOUND })
  id: string;
}
