import { ApiProperty, ApiPropertyOptional } from "@nestjs/swagger";
import { IsIn, IsISO8601 } from "class-validator";
import { STATION_MESSAGES } from "../../constants/messages";
import { Trim } from "../../utils/transformers";
import { Satisfies } from "../../utils/validators/satisfies.validator";
import { Strict } from "../../utils/validators/strict.decorator";
import { CHANGE_DECISIONS, type ChangeDecisionKind } from "../domain/station";

@Strict()
export class DecideChangeDto {
  @ApiProperty({ enum: CHANGE_DECISIONS })
  @IsIn(CHANGE_DECISIONS, { message: STATION_MESSAGES.CHANGE_DECISION_INVALID })
  decision: ChangeDecisionKind;

  /** When the change the admin was shown was submitted. */
  @ApiProperty()
  @IsISO8601({}, { message: STATION_MESSAGES.CHANGE_OUTDATED })
  submittedAt: string;

  /** The owner sees it. */
  @ApiPropertyOptional({ maxLength: 500, description: "Required to reject" })
  @Satisfies((note, { decision }) => decision !== "rejected" || !!note, STATION_MESSAGES.CHANGE_NOTE_REQUIRED)
  @Satisfies((note) => note === undefined || (typeof note === "string" && [...note].length <= 500), STATION_MESSAGES.NOTE_INVALID)
  @Trim()
  note?: string;
}
