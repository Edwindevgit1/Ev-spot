import { ApiProperty, ApiPropertyOptional } from "@nestjs/swagger";
import { IsIn, IsString } from "class-validator";
import { FIELD_MESSAGES } from "../../constants/messages";
import { Trim } from "../../utils/transformers";
import { PHONE } from "../../utils/validators/patterns";
import { MaxText, MinText, Satisfies } from "../../utils/validators/satisfies.validator";
import { EmailField, NewPasswordField } from "./fields";

/** Admin accounts are never self-service. */
export const SIGN_UP_ROLES = ["user", "owner"] as const;
export type SignUpRole = (typeof SIGN_UP_ROLES)[number];

/** Spaces and dashes are left out of the check, and kept in what is stored until the account is made. */
const digits = (phone: unknown): string => (typeof phone === "string" ? phone.replace(/[\s-]/g, "") : "");

export class SignUpDto {
  @ApiProperty({ minLength: 2, maxLength: 80, example: "Asha Nair" })
  @MaxText(80, FIELD_MESSAGES.NAME_TOO_LONG)
  @MinText(2, FIELD_MESSAGES.NAME_REQUIRED)
  @IsString({ message: FIELD_MESSAGES.NAME_REQUIRED })
  @Trim()
  name: string;

  @EmailField()
  email: string;

  @NewPasswordField()
  password: string;

  @ApiPropertyOptional({ enum: SIGN_UP_ROLES, default: "user" })
  @IsIn(SIGN_UP_ROLES)
  role: SignUpRole = "user";

  /** Owners must give a mobile number so the station can be contacted. */
  @ApiPropertyOptional({ example: "+91 98765-43210", description: "10 to 15 digits. Required when role is owner" })
  @Satisfies((phone) => !digits(phone) || PHONE.test(digits(phone)), FIELD_MESSAGES.PHONE_INVALID)
  @Satisfies((phone, body) => body.role !== "owner" || !!digits(phone), FIELD_MESSAGES.PHONE_REQUIRED)
  @Satisfies((phone) => phone === undefined || typeof phone === "string", "phone must be text")
  @Trim()
  phone?: string;
}
