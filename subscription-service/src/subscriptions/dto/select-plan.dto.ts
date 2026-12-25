import { ApiProperty } from "@nestjs/swagger";
import { IsIn } from "class-validator";
import { SUBSCRIPTION_MESSAGES } from "../../constants/messages";
import { PLAN_MODELS, type PlanModel } from "../../constants/plans";
import { Strict } from "../../utils/validators/strict.decorator";

@Strict()
export class SelectPlanDto {
  @ApiProperty({ enum: PLAN_MODELS })
  @IsIn(PLAN_MODELS, { message: SUBSCRIPTION_MESSAGES.PLAN_UNAVAILABLE })
  model: PlanModel;
}
