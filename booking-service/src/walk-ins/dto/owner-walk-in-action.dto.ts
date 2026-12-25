import { ApiProperty } from "@nestjs/swagger";
import { IsInt, IsNumber, IsPositive, Max, Min } from "class-validator";
import { WALKIN_MESSAGES as M } from "../../constants/messages";
import { Trim } from "../../utils/transformers";
import { MaxText, MinText, Satisfies } from "../../utils/validators/satisfies.validator";
import { Strict } from "../../utils/validators/strict.decorator";

/** The owner picks the charger that is free, by its place in the station's list. */
@Strict()
export class AcceptWalkInDto {
  @ApiProperty({ type: "integer", minimum: 0, maximum: 20 })
  @Max(20, { message: M.CHARGER_INVALID })
  @Min(0, { message: M.CHARGER_INVALID })
  @IsInt({ message: M.CHARGER_INVALID })
  chargerIndex: number;
}

/** Declining a request, or withdrawing a reserved charger: always with a reason, which the driver sees. */
@Strict()
export class DeclineWalkInDto {
  @ApiProperty({ minLength: 3, maxLength: 300 })
  @MaxText(300, M.REASON_REQUIRED)
  @MinText(3, M.REASON_REQUIRED)
  @Trim()
  reason: string;
}

/** The battery levels when charging starts, in percent. */
@Strict()
export class StartWalkInDto {
  @ApiProperty({ minimum: 0, maximum: 99 })
  @Max(99, { message: M.SOC_INVALID })
  @Min(0, { message: M.SOC_INVALID })
  @IsNumber({}, { message: M.SOC_INVALID })
  socCurrent: number;

  @ApiProperty({ minimum: 1, maximum: 100, description: "The level wanted, above the current one" })
  @Satisfies<number>((target, { socCurrent }) => !(typeof socCurrent === "number" && socCurrent >= 0 && socCurrent <= 99) || target > socCurrent, M.SOC_INVALID)
  @Max(100, { message: M.SOC_INVALID })
  @Min(1, { message: M.SOC_INVALID })
  @IsNumber({}, { message: M.SOC_INVALID })
  socTarget: number;
}

@Strict()
export class FinishWalkInDto {
  @ApiProperty({ exclusiveMinimum: true, minimum: 0, maximum: 1000, description: "The energy the charger delivered, in kWh: at most what the car's battery holds" })
  @Max(1000, { message: M.CONSUMED_INVALID })
  @IsPositive({ message: M.CONSUMED_INVALID })
  @IsNumber({}, { message: M.CONSUMED_INVALID })
  consumedKwh: number;
}
