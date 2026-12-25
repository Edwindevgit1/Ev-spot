import { ApiProperty, ApiPropertyOptional } from "@nestjs/swagger";
import { IsIn, IsString, Matches } from "class-validator";
import { FIELD_MESSAGES } from "../../constants/messages";
import { type Role, ROLES } from "../../roles/roles.enum";
import { Compact, Lowercase, Trim } from "../../utils/transformers";
import { Optional } from "../../utils/validators/optional.decorator";
import { EMAIL, PHONE } from "../../utils/validators/patterns";
import { MaxText, MinText } from "../../utils/validators/satisfies.validator";

/**
 * Sent by the auth service when an emailed code is entered, or by the admin script. The auth service has already checked the
 * sign-up; it is checked again here, because this service owns the record.
 */
export class CreateAccountDto {
  @ApiProperty({ minLength: 1, maxLength: 80 })
  @MaxText(80)
  @MinText(1)
  @IsString()
  @Trim()
  name: string;

  @ApiProperty({ format: "email", maxLength: 254 })
  @Matches(EMAIL, { message: FIELD_MESSAGES.EMAIL_INVALID })
  @MaxText(254)
  @IsString()
  @Lowercase()
  @Trim()
  email: string;

  @ApiPropertyOptional({ example: "9876543210" })
  @Matches(PHONE, { message: FIELD_MESSAGES.PHONE_INVALID })
  @Compact()
  @Optional()
  phone?: string;

  @ApiProperty({ enum: ROLES })
  @IsIn(ROLES)
  role: Role;
}
