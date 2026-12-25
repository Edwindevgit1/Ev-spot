import { ApiProperty, ApiPropertyOptional } from "@nestjs/swagger";
import { IsIn, IsString } from "class-validator";
import { MaxText, MinText } from "../../utils/validators/satisfies.validator";
import { SIGN_UP_ROLES, type SignUpRole } from "./sign-up.dto";

export class GoogleLoginDto {
  /** The access token the Google sign-in button returns. */
  @ApiProperty({ maxLength: 4096 })
  @MaxText(4096)
  @MinText(1)
  @IsString({ message: "Google sign-in did not work. Try again." })
  accessToken: string;
}

export class GoogleSignUpDto extends GoogleLoginDto {
  /** Owners must use email sign-up (they give a mobile number). */
  @ApiPropertyOptional({ enum: SIGN_UP_ROLES, default: "user" })
  @IsIn(SIGN_UP_ROLES)
  role: SignUpRole = "user";
}
