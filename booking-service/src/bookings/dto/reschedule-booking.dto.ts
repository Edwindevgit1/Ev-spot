import { ApiProperty } from "@nestjs/swagger";
import { Strict } from "../../utils/validators/strict.decorator";
import { IsMoment } from "./booking-fields.decorator";

@Strict()
export class RescheduleBookingDto {
  @ApiProperty({ format: "date-time", description: "The start of the new one-hour slot, on the same charger" })
  @IsMoment()
  startsAt: string;
}
