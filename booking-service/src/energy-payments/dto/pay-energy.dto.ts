import { ApiPropertyOptional } from "@nestjs/swagger";
import { STUCK_PAYMENT_MESSAGES } from "../../constants/messages";
import { Optional } from "../../utils/validators/optional.decorator";
import { Satisfies } from "../../utils/validators/satisfies.validator";
import { Strict } from "../../utils/validators/strict.decorator";

/** The driver's payment for the energy. */
@Strict()
export class PayEnergyDto {
  @ApiPropertyOptional({ type: "integer", minimum: 1, description: "The amount the driver was shown and confirmed. When another amount is due, nothing is taken." })
  @Satisfies((amount) => Number.isSafeInteger(amount) && (amount as number) > 0, STUCK_PAYMENT_MESSAGES.AMOUNT_CHANGED)
  @Optional()
  expectedAmountPaise?: number;
}
