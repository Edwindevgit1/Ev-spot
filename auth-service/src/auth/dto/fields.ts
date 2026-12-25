import { applyDecorators } from "@nestjs/common";
import { ApiProperty } from "@nestjs/swagger";
import { IsString, Matches } from "class-validator";
import { FIELD_MESSAGES } from "../../constants/messages";
import { Lowercase, Trim } from "../../utils/transformers";
import { EMAIL } from "../../utils/validators/patterns";
import { MaxText, MinText, Satisfies } from "../../utils/validators/satisfies.validator";

/*
 * The fields that several requests have. applyDecorators runs its list from the first to the last, so here, unlike above a
 * field, the rule to report first comes first.
 */

export const EmailField = (): PropertyDecorator =>
  applyDecorators(
    ApiProperty({ format: "email", maxLength: 254, example: "asha@example.com" }),
    Trim(),
    Lowercase(),
    IsString({ message: FIELD_MESSAGES.EMAIL_INVALID }),
    MaxText(254),
    Matches(EMAIL, { message: FIELD_MESSAGES.EMAIL_INVALID }),
  );

/** The 6-digit code from an email. */
export const CodeField = (): PropertyDecorator =>
  applyDecorators(
    ApiProperty({ example: "042137", description: "The 6-digit code from the email" }),
    Trim(),
    IsString({ message: FIELD_MESSAGES.CODE_INVALID }),
    Matches(/^\d{6}$/, { message: FIELD_MESSAGES.CODE_INVALID }),
  );

/** A password somebody already has. It may predate the rules for a new one. */
export const PasswordField = (): PropertyDecorator =>
  applyDecorators(ApiProperty({ format: "password", maxLength: 1024 }), IsString({ message: FIELD_MESSAGES.PASSWORD_REQUIRED }), MinText(1, FIELD_MESSAGES.PASSWORD_REQUIRED), MaxText(1024));

/** The password rule for any new password (sign-up and reset). */
export const NewPasswordField = (): PropertyDecorator =>
  applyDecorators(
    ApiProperty({ format: "password", minLength: 8, description: "At least 8 characters, at most 72 bytes" }),
    IsString({ message: FIELD_MESSAGES.PASSWORD_REQUIRED }),
    MinText(8, FIELD_MESSAGES.PASSWORD_TOO_SHORT),
    // bcrypt ignores everything after 72 bytes, so reject instead of silently truncating.
    Satisfies((password) => typeof password === "string" && Buffer.byteLength(password, "utf8") <= 72, FIELD_MESSAGES.PASSWORD_TOO_LONG),
  );
