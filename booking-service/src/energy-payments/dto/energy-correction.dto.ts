import { ApiProperty, ApiPropertyOptional } from "@nestjs/swagger";

/** Why the owner cannot correct the energy now. */
export type CorrectionBlockedReason = "not_awaiting_payment" | "payment_in_progress" | "limit_reached";

export class CorrectionEntryDto {
  @ApiProperty({ format: "date-time" })
  at: string;

  @ApiProperty({ enum: ["owner", "support"], description: "The station's owner, or EV Spot support" })
  by: "owner" | "support";

  @ApiProperty({ enum: ["energy_corrected", "written_off"] })
  action: "energy_corrected" | "written_off";

  @ApiPropertyOptional({ description: "The owner's own reason. Never sent for a support entry." })
  reason?: string;

  @ApiPropertyOptional()
  kwhBefore?: number;

  @ApiPropertyOptional()
  kwhAfter?: number;

  @ApiProperty({ type: "integer" })
  paiseBefore: number;

  @ApiProperty({ type: "integer" })
  paiseAfter: number;
}

export class CorrectionInfoDto {
  @ApiProperty({ description: "Whether the server would accept a correction right now" })
  canCorrect: boolean;

  @ApiPropertyOptional({ enum: ["not_awaiting_payment", "payment_in_progress", "limit_reached"] })
  blockedReason?: CorrectionBlockedReason;

  @ApiProperty()
  used: number;

  @ApiProperty()
  max: number;

  @ApiPropertyOptional({ description: "What the session records now: the energy and the amount due (only while awaiting payment)" })
  currentKwh?: number;

  @ApiPropertyOptional({ type: "integer" })
  currentPaise?: number;

  @ApiProperty({ type: [CorrectionEntryDto] })
  history: CorrectionEntryDto[];
}

/** What a correction would change, priced by the server. */
export class CorrectionPreviewDto {
  @ApiProperty()
  currentKwh: number;

  @ApiProperty({ type: "integer" })
  currentPaise: number;

  @ApiProperty()
  proposedKwh: number;

  @ApiProperty({ type: "integer" })
  proposedPaise: number;
}

export class CorrectionPreviewWrapperDto {
  @ApiProperty({ type: CorrectionPreviewDto })
  preview: CorrectionPreviewDto;
}
