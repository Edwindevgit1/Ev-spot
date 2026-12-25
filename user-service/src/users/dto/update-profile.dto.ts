import { ApiPropertyOptional } from "@nestjs/swagger";
import { IsString } from "class-validator";
import { FIELD_MESSAGES } from "../../constants/messages";
import { Compact, Trim } from "../../utils/transformers";
import { Optional } from "../../utils/validators/optional.decorator";
import { PHONE } from "../../utils/validators/patterns";
import { MaxText, MinText, Satisfies } from "../../utils/validators/satisfies.validator";
import { Strict } from "../../utils/validators/strict.decorator";

/** Fields people may change on their own profile. Email, role and password have their own flows. */
@Strict()
export class UpdateProfileDto {
  @ApiPropertyOptional({ minLength: 2, maxLength: 80, example: "Asha Nair" })
  @MaxText(80, FIELD_MESSAGES.NAME_TOO_LONG)
  @MinText(2, FIELD_MESSAGES.NAME_REQUIRED)
  @IsString({ message: FIELD_MESSAGES.NAME_REQUIRED })
  @Trim()
  @Optional()
  name?: string;

  @ApiPropertyOptional({ example: "+91 98765-43210", description: "10 to 15 digits. An empty string removes the number; owners cannot remove it" })
  @Satisfies((phone) => typeof phone === "string" && (phone === "" || PHONE.test(phone)), FIELD_MESSAGES.PHONE_INVALID)
  @Compact()
  @Optional()
  phone?: string;
}
