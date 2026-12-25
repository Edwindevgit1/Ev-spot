import { ApiProperty } from "@nestjs/swagger";
import { IsString } from "class-validator";
import { MaxText, MinText } from "../../utils/validators/satisfies.validator";
import { Strict } from "../../utils/validators/strict.decorator";

/** What Razorpay's window hands the browser. */
@Strict()
export class ConfirmTopUpDto {
  @ApiProperty({ minLength: 1, maxLength: 100 })
  @MaxText(100)
  @MinText(1)
  @IsString()
  paymentId: string;

  @ApiProperty({ minLength: 1, maxLength: 200 })
  @MaxText(200)
  @MinText(1)
  @IsString()
  signature: string;
}
