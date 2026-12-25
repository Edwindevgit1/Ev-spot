import { ApiProperty } from "@nestjs/swagger";
import { Type } from "class-transformer";
import { IsNumber, IsPositive, Max } from "class-validator";
import { STUCK_PAYMENT_MESSAGES as M } from "../../constants/messages";
import { Trim } from "../../utils/transformers";
import { MaxText, MinText } from "../../utils/validators/satisfies.validator";
import { Strict } from "../../utils/validators/strict.decorator";

/** The owner's correction. That the car's battery can hold the energy needs the session, so the service checks it. */
@Strict()
export class CorrectEnergyDto {
  @ApiProperty({ description: "The energy actually delivered", exclusiveMinimum: true, minimum: 0, maximum: 1000 })
  @Max(1000, { message: M.KWH_INVALID })
  @IsPositive({ message: M.KWH_INVALID })
  @IsNumber({}, { message: M.KWH_INVALID })
  consumedKwh: number;

  @ApiProperty({ minLength: 3, maxLength: 300 })
  @MaxText(300, M.REASON_SHORT_CORRECTION)
  @MinText(3, M.REASON_SHORT_CORRECTION)
  @Trim()
  reason: string;
}

/** The energy to price, without correcting anything. */
@Strict()
export class CorrectionPreviewQueryDto {
  @ApiProperty({ exclusiveMinimum: true, minimum: 0, maximum: 1000 })
  @Max(1000, { message: M.KWH_INVALID })
  @IsPositive({ message: M.KWH_INVALID })
  @IsNumber({}, { message: M.KWH_INVALID })
  @Type(() => Number)
  consumedKwh: number;
}
