import { ApiPropertyOptional } from "@nestjs/swagger";
import { IsNumber, Max, Min } from "class-validator";
import { BOOKING_MESSAGES as M } from "../../constants/messages";
import { Optional } from "../../utils/validators/optional.decorator";
import { Satisfies } from "../../utils/validators/satisfies.validator";
import { Strict } from "../../utils/validators/strict.decorator";

/** The battery levels when charging starts, in percent. Required for a booking made without them; otherwise they replace the booked ones. */
@Strict()
export class StartBookingDto {
  @ApiPropertyOptional({ minimum: 0, maximum: 99 })
  @Max(99, { message: M.SOC_INVALID })
  @Min(0, { message: M.SOC_INVALID })
  @IsNumber({}, { message: M.SOC_INVALID })
  @Optional()
  socCurrent?: number;

  @ApiPropertyOptional({ minimum: 1, maximum: 100, description: "The level wanted, above the current one" })
  @Satisfies<number>((target, { socCurrent }) => !(typeof socCurrent === "number" && target !== undefined) || target > socCurrent, M.SOC_INVALID)
  @Max(100, { message: M.SOC_INVALID })
  @Min(1, { message: M.SOC_INVALID })
  @IsNumber({}, { message: M.SOC_INVALID })
  @Optional()
  socTarget?: number;
}
