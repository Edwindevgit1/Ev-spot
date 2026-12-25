import { ApiPropertyOptional } from "@nestjs/swagger";
import { IsString } from "class-validator";
import { Trim } from "../../utils/transformers";
import { Optional } from "../../utils/validators/optional.decorator";
import { MaxText } from "../../utils/validators/satisfies.validator";
import { Strict } from "../../utils/validators/strict.decorator";

@Strict()
export class CancelBookingDto {
  @ApiPropertyOptional({ maxLength: 300, description: "Needed within 3 hours of the slot: the station owner then decides" })
  @MaxText(300, "Keep the reason under 300 characters.")
  @IsString()
  @Trim()
  @Optional()
  reason?: string;
}
