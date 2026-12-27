import { ApiProperty, ApiPropertyOptional } from "@nestjs/swagger";
import { Matches, ValidateIf } from "class-validator";
import { BOOKING_MESSAGES as M } from "../../constants/messages";
import { Optional } from "../../utils/validators/optional.decorator";
import { Satisfies } from "../../utils/validators/satisfies.validator";
import { Strict } from "../../utils/validators/strict.decorator";
import { IsBatteryLevel, IsChargerIndex, IsMoment, IsRecordId, REQUEST_KEY } from "./booking-fields.decorator";

/** One level without the other is refused, so both are checked as soon as either is sent. */
const givesSoc = (o: { socCurrent?: number; socTarget?: number }) => o.socCurrent !== undefined || o.socTarget !== undefined;

@Strict()
export class CreateBookingDto {
  @ApiProperty()
  @IsRecordId()
  stationId: string;

  @ApiProperty()
  @IsRecordId()
  carId: string;

  @ApiProperty({ format: "date-time", description: "The start of a one-hour slot, on the hour in India time" })
  @IsMoment()
  startsAt: string;

  @ApiPropertyOptional({ minimum: 0, maximum: 99, description: "Battery level now, in percent. Sent with socTarget, or neither: the station then enters both when charging starts." })
  @IsBatteryLevel(99)
  @ValidateIf(givesSoc)
  socCurrent?: number;

  @ApiPropertyOptional({ minimum: 0, maximum: 100, description: "The level wanted, above the current one" })
  @Satisfies<number>((target, { socCurrent }) => !(typeof socCurrent === "number" && socCurrent >= 0 && socCurrent <= 99) || target > socCurrent, M.SOC_INVALID)
  @IsBatteryLevel(100)
  @ValidateIf(givesSoc)
  socTarget?: number;

  @ApiPropertyOptional({ type: "integer", minimum: 0, maximum: 20, description: "Which charger of the station. Without it, the fastest one that fits the car." })
  @IsChargerIndex()
  @Optional()
  chargerIndex?: number;

  @ApiPropertyOptional({ pattern: REQUEST_KEY.source, description: "Idempotency key, such as a UUID. The same key with the same request returns the original booking." })
  @Matches(REQUEST_KEY, { message: M.REQUEST_ID_INVALID })
  @Optional()
  clientRequestId?: string;
}

/** The `:clientRequestId` in an address: the same format as when booking. */
export class BookingRequestParamDto {
  @ApiProperty({ pattern: REQUEST_KEY.source })
  @Matches(REQUEST_KEY, { message: M.REQUEST_ID_INVALID })
  clientRequestId: string;
}
