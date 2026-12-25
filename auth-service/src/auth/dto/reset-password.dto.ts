import { ApiProperty } from "@nestjs/swagger";
import { IsString } from "class-validator";
import { MaxText, MinText } from "../../utils/validators/satisfies.validator";
import { EmailField, NewPasswordField } from "./fields";

export class ResetPasswordDto {
  @EmailField()
  email: string;

  /** The one-time token returned when the code was verified. */
  @ApiProperty({ minLength: 20, maxLength: 200 })
  @MaxText(200)
  @MinText(20)
  @IsString({ message: "Your reset session expired. Start again." })
  resetToken: string;

  @NewPasswordField()
  password: string;
}
