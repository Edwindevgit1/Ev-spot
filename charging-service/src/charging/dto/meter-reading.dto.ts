import { ApiProperty, ApiPropertyOptional } from "@nestjs/swagger";
import { IsInt, IsNumber, Max, Min } from "class-validator";
import { Optional } from "../../utils/validators/optional.decorator";
import { Strict } from "../../utils/validators/strict.decorator";

/** What a charger sends with a start or a stop. */
@Strict()
export class MeterReadingDto {
  @ApiProperty({ type: "integer", minimum: 0, maximum: 1_000_000_000_000, example: 512_500, description: "The meter's running total in watt-hours, as a charger's energy meter counts it" })
  @Max(1_000_000_000_000)
  @Min(0)
  @IsInt()
  meterWh: number;

  @ApiPropertyOptional({ minimum: 0, maximum: 100, example: 45, description: "The battery's state of charge" })
  @Max(100)
  @Min(0)
  @IsNumber()
  @Optional()
  socPercent?: number;
}

/** What it sends on the way. */
@Strict()
export class ProgressReadingDto extends MeterReadingDto {
  @ApiPropertyOptional({ minimum: 0, maximum: 1000, example: 30 })
  @Max(1000)
  @Min(0)
  @IsNumber()
  @Optional()
  powerKw?: number;
}
