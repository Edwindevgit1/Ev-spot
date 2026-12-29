import { ApiProperty, ApiPropertyOptional } from "@nestjs/swagger";
import { Type } from "class-transformer";
import { IsIn, IsInt, IsNumber, Matches, Max, Min } from "class-validator";
import { SESSION_KINDS, type SessionKind } from "../../energy-payments/domain/payable-session";
import { OBJECT_ID } from "../../utils/validators/patterns";
import { Strict } from "../../utils/validators/strict.decorator";

export class ChargerSessionQueryDto {
  @ApiProperty()
  @Matches(OBJECT_ID, { message: "Not a valid id." })
  stationId: string;

  @ApiProperty({ type: "integer", minimum: 0, maximum: 99 })
  @Max(99)
  @Min(0)
  @IsInt()
  @Type(() => Number)
  chargerIndex: number;
}

/** What a charger measured for a session, once its charging has stopped. */
@Strict()
export class SessionEnergyDto {
  @ApiProperty({ enum: SESSION_KINDS })
  @IsIn(SESSION_KINDS)
  kind: SessionKind;

  @ApiProperty()
  @Matches(OBJECT_ID, { message: "Not a valid id." })
  id: string;

  @ApiProperty({ minimum: 0, maximum: 1000 })
  @Max(1000)
  @Min(0)
  @IsNumber()
  consumedKwh: number;
}

export class ChargerSessionDto {
  @ApiProperty({ enum: SESSION_KINDS })
  kind: SessionKind;

  @ApiProperty()
  id: string;

  @ApiProperty()
  userId: string;

  @ApiProperty()
  ownerId: string;

  @ApiProperty()
  stationId: string;

  @ApiProperty({ type: "integer" })
  chargerIndex: number;

  @ApiProperty()
  chargerLabel: string;

  @ApiProperty()
  stationName: string;

  @ApiPropertyOptional()
  batteryKwh?: number;

  @ApiPropertyOptional({ description: "The energy the session is expected to take, from the battery levels" })
  expectedKwh?: number;

  @ApiPropertyOptional({ description: "When charging must end because the next slot on this charger is booked" })
  stopBy?: string;
}

export class ChargerSessionWrapperDto {
  @ApiProperty({ type: ChargerSessionDto, nullable: true, description: "Null when nobody is charging there" })
  session: ChargerSessionDto | null;
}

export class EnergyAnswerDto {
  @ApiProperty({
    enum: ["recorded", "already_finished", "refused"],
    description:
      "recorded: this call finished the session. already_finished: it had been finished before, with `consumedKwh`. refused: it cannot take this reading, for the reason given; the owner enters the energy by hand.",
  })
  outcome: "recorded" | "already_finished" | "refused";

  @ApiPropertyOptional()
  consumedKwh?: number;

  @ApiPropertyOptional()
  reason?: string;
}
