import { ApiProperty, ApiPropertyOptional } from "@nestjs/swagger";
import { IsBoolean } from "class-validator";
import { SUBSCRIPTION_MESSAGES as M } from "../../constants/messages";
import { MAX_MONTHLY_RUPEES } from "../../constants/plans";
import { Optional } from "../../utils/validators/optional.decorator";
import { Satisfies } from "../../utils/validators/satisfies.validator";
import { Strict } from "../../utils/validators/strict.decorator";

const ENABLED_INVALID = "Enabled must be true or false.";
const twoDecimals = (n: number) => Math.abs(n * 100 - Math.round(n * 100)) < 1e-6;
/** More than 0, at most `max`, and nothing smaller than a hundredth. */
const Priced = (max: number, message: string) => Satisfies((n) => typeof n === "number" && n > 0 && n <= max && twoDecimals(n), message);

/** The admin sends rupees; the server works in paise. */
@Strict()
export class UpdatePlanDto {
  @ApiPropertyOptional({ example: 499.5, maximum: MAX_MONTHLY_RUPEES, description: "The fixed plan only" })
  @Priced(MAX_MONTHLY_RUPEES, M.AMOUNT_INVALID)
  @Optional()
  monthlyAmountRupees?: number;

  @ApiPropertyOptional({ example: 10, maximum: 100, description: "The commission plan only" })
  @Priced(100, M.PERCENT_INVALID)
  @Optional()
  commissionPercent?: number;

  @ApiPropertyOptional()
  @IsBoolean({ message: ENABLED_INVALID })
  @Optional()
  enabled?: boolean;
}

@Strict()
export class SetEnabledDto {
  @ApiProperty()
  @IsBoolean({ message: ENABLED_INVALID })
  enabled: boolean;
}
