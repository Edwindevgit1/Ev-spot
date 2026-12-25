import { ApiProperty, ApiPropertyOptional } from "@nestjs/swagger";
import { Matches } from "class-validator";
import { REQUEST_KEY } from "../../bookings/dto/booking-fields.decorator";
import { WALKIN_MESSAGES as M } from "../../constants/messages";
import { Optional } from "../../utils/validators/optional.decorator";
import { MinText } from "../../utils/validators/satisfies.validator";
import { Strict } from "../../utils/validators/strict.decorator";

/** What a driver sends when they ask for a charger here. */
@Strict()
export class CreateWalkInDto {
  @ApiProperty()
  @MinText(1, M.STATION_NOT_FOUND)
  stationId: string;

  @ApiProperty()
  @MinText(1, M.STATION_NOT_FOUND)
  carId: string;

  @ApiPropertyOptional({ pattern: REQUEST_KEY.source, description: "Idempotency key, in the same format as a booking's" })
  @Matches(REQUEST_KEY, { message: M.REQUEST_ID_INVALID })
  @Optional()
  clientRequestId?: string;
}
