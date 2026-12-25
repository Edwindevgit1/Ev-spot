import { ApiPropertyOptional } from "@nestjs/swagger";
import { IsIn } from "class-validator";
import { SUBSCRIPTION_STATUSES, type SubscriptionStatus } from "../../constants/plans";
import { Optional } from "../../utils/validators/optional.decorator";

const SHOWN = [...SUBSCRIPTION_STATUSES, "cancelled", "none"] as const;

export class AdminOwnersQueryDto {
  @ApiPropertyOptional({ enum: SHOWN, description: "`none`: owners who never chose a plan" })
  @IsIn(SHOWN)
  @Optional()
  status?: SubscriptionStatus | "cancelled" | "none";
}
