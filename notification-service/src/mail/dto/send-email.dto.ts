import { ApiProperty } from "@nestjs/swagger";
import { IsString, Matches } from "class-validator";
import { Trim } from "../../utils/transformers";
import { EMAIL } from "../../utils/validators/patterns";
import { MaxText, MinText } from "../../utils/validators/satisfies.validator";

/** From the auth service: one email, already written. */
export class SendEmailDto {
  @ApiProperty({ example: "asha@example.test", maxLength: 254 })
  @MaxText(254)
  @Matches(EMAIL, { message: "to must be an email address" })
  @Trim()
  to: string;

  @ApiProperty({ minLength: 1, maxLength: 200 })
  @MaxText(200)
  @MinText(1)
  @IsString()
  subject: string;

  @ApiProperty({ minLength: 1, maxLength: 20_000 })
  @MaxText(20_000)
  @MinText(1)
  @IsString()
  text: string;

  @ApiProperty({ minLength: 1, maxLength: 50_000 })
  @MaxText(50_000)
  @MinText(1)
  @IsString()
  html: string;
}
