import { ApiProperty, ApiPropertyOptional } from "@nestjs/swagger";
import { Matches } from "class-validator";
import { BOOKING_MESSAGES as M } from "../../constants/messages";
import { Optional } from "../../utils/validators/optional.decorator";
import { FromText, IsBatteryLevel, IsChargerIndex, IsMoment, IsRecordId } from "./booking-fields.decorator";

export class QuoteQueryDto {
  @ApiProperty()
  @IsRecordId()
  stationId: string;

  @ApiProperty()
  @IsRecordId()
  carId: string;

  @ApiProperty({ minimum: 0, maximum: 99 })
  @IsBatteryLevel(99)
  @FromText()
  socCurrent: number;

  @ApiProperty({ minimum: 0, maximum: 100 })
  @IsBatteryLevel(100)
  @FromText()
  socTarget: number;

  @ApiPropertyOptional({ type: "integer", minimum: 0, maximum: 20 })
  @IsChargerIndex()
  @FromText()
  @Optional()
  chargerIndex?: number;
}

export class TakenQueryDto {
  @ApiProperty()
  @IsRecordId()
  stationId: string;

  @ApiProperty({ type: "integer", minimum: 0, maximum: 20 })
  @IsChargerIndex()
  @FromText()
  chargerIndex: number;

  @ApiProperty({ format: "date-time" })
  @IsMoment()
  from: string;

  @ApiProperty({ format: "date-time", description: "At most two days after `from`" })
  @IsMoment()
  to: string;
}

/** One day's free slots at a station, for a car. The service checks that the date is a real one within the booking window. */
export class SlotsQueryDto {
  @ApiProperty()
  @IsRecordId()
  stationId: string;

  @ApiProperty()
  @IsRecordId()
  carId: string;

  @ApiProperty({ example: "tomorrow", description: 'YYYY-MM-DD in India time, or "today" or "tomorrow", which the server resolves on its own clock' })
  @Matches(/^(\d{4}-\d{2}-\d{2}|today|tomorrow)$/, { message: M.SLOTS_DATE_INVALID })
  date: string;

  @ApiPropertyOptional({ type: "integer", minimum: 0, maximum: 20 })
  @IsChargerIndex()
  @FromText()
  @Optional()
  chargerIndex?: number;
}
