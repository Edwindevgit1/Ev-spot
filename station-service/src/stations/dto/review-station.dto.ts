import { ApiProperty, ApiPropertyOptional } from "@nestjs/swagger";
import { IsIn } from "class-validator";
import { STATION_MESSAGES } from "../../constants/messages";
import { Trim } from "../../utils/transformers";
import { Satisfies } from "../../utils/validators/satisfies.validator";
import { Strict } from "../../utils/validators/strict.decorator";
import { REVIEW_DECISIONS, type ReviewDecision } from "../domain/station";

@Strict()
export class ReviewStationDto {
  @ApiProperty({ enum: REVIEW_DECISIONS })
  @IsIn(REVIEW_DECISIONS, { message: STATION_MESSAGES.REVIEW_INVALID })
  decision: ReviewDecision;

  /** The owner sees it. */
  @ApiPropertyOptional({ maxLength: 500, description: "Required to reject or to ask for a correction" })
  @Satisfies((note, { decision }) => !REVIEW_DECISIONS.includes(decision as ReviewDecision) || decision === "approved" || !!note, STATION_MESSAGES.NOTE_REQUIRED)
  @Satisfies((note) => note === undefined || (typeof note === "string" && [...note].length <= 500), STATION_MESSAGES.NOTE_INVALID)
  @Trim()
  note?: string;
}
