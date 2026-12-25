import { ApiProperty } from "@nestjs/swagger";
import { IsIn } from "class-validator";
import { Strict } from "../../utils/validators/strict.decorator";

const OUTCOMES = ["success", "failure"] as const;

@Strict()
export class TestPaymentDto {
  @ApiProperty({ enum: OUTCOMES })
  @IsIn(OUTCOMES)
  outcome: (typeof OUTCOMES)[number];
}
