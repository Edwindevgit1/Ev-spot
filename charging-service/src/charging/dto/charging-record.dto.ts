import { ApiProperty, ApiPropertyOptional } from "@nestjs/swagger";
import { REPORT_STATES, type ReportState, SESSION_KINDS, type SessionKind } from "../domain/charging-record";

/** What a request answers with. */

/** Where the reading stands with the session's bill. */
export class BillingDto {
  @ApiProperty({ enum: REPORT_STATES })
  state: ReportState;

  @ApiPropertyOptional({ description: "The energy the booking service holds for the session" })
  bookedKwh?: number;

  @ApiPropertyOptional({ description: "Why the booking service could not take the reading" })
  reason?: string;
}

/** One charging record, as the web app and a charger see it. */
export class ChargingRecordDto {
  @ApiProperty()
  id: string;

  @ApiProperty({ enum: SESSION_KINDS })
  kind: SessionKind;

  @ApiProperty()
  sessionId: string;

  @ApiProperty()
  stationName: string;

  @ApiProperty()
  chargerLabel: string;

  @ApiProperty({ enum: ["charging", "stopped"] })
  status: "charging" | "stopped";

  @ApiProperty({ description: "Energy delivered so far, or in all once stopped" })
  consumedKwh: number;

  @ApiPropertyOptional()
  expectedKwh?: number;

  @ApiPropertyOptional()
  powerKw?: number;

  @ApiPropertyOptional()
  socPercent?: number;

  @ApiProperty({ format: "date-time" })
  startedAt: string;

  @ApiProperty({ format: "date-time" })
  lastReadingAt: string;

  @ApiPropertyOptional({ format: "date-time" })
  stoppedAt?: string;

  @ApiProperty({ type: BillingDto })
  billing: BillingDto;
}

/** The record a charger's report belongs to. */
export class ReportedRecordDto {
  @ApiProperty({ type: ChargingRecordDto })
  record: ChargingRecordDto;
}

export class SessionRecordDto {
  @ApiProperty({ type: ChargingRecordDto, nullable: true, description: "Null when no charger recorded the session: most are still entered by the owner" })
  record: ChargingRecordDto | null;
}

export class OwnerRecordsDto {
  @ApiProperty({ type: [ChargingRecordDto], description: "Newest first" })
  records: ChargingRecordDto[];
}
