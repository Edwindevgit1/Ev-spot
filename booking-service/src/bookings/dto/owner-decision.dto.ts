import { ApiProperty, ApiPropertyOptional } from "@nestjs/swagger";
import { IsIn, IsNumber, IsString, Max, Min } from "class-validator";
import { BOOKING_MESSAGES as M } from "../../constants/messages";
import { Trim } from "../../utils/transformers";
import { Optional } from "../../utils/validators/optional.decorator";
import { MaxText, MinText } from "../../utils/validators/satisfies.validator";
import { Strict } from "../../utils/validators/strict.decorator";
import { MAX_ISSUE_LENGTH, MAX_REASON_LENGTH, MIN_NOTE_LENGTH } from "../booking.constants";
import { ISSUE_KINDS, type IssueKind } from "../domain/booking";

/** Turning a booking down, or cancelling a confirmed one: always with a reason, which the driver sees. */
@Strict()
export class RejectBookingDto {
  @ApiProperty({ minLength: MIN_NOTE_LENGTH, maxLength: MAX_REASON_LENGTH })
  @MaxText(MAX_REASON_LENGTH, `Keep the reason under ${MAX_REASON_LENGTH} characters.`)
  @MinText(MIN_NOTE_LENGTH, M.REASON_REQUIRED)
  @Trim()
  reason: string;
}

@Strict()
export class ReportIssueDto {
  @ApiProperty({ enum: ISSUE_KINDS })
  @IsIn(ISSUE_KINDS, { message: M.ISSUE_KIND_INVALID })
  kind: IssueKind;

  @ApiProperty({ minLength: MIN_NOTE_LENGTH, maxLength: MAX_ISSUE_LENGTH })
  @MaxText(MAX_ISSUE_LENGTH, `Keep the note under ${MAX_ISSUE_LENGTH} characters.`)
  @MinText(MIN_NOTE_LENGTH, M.ISSUE_NOTE_REQUIRED)
  @Trim()
  note: string;
}

@Strict()
export class CompleteBookingDto {
  @ApiProperty({ minimum: 0, maximum: 1000, description: "The energy delivered, in kWh: at most what the car's battery holds" })
  @Max(1000, { message: M.CONSUMED_INVALID })
  @Min(0, { message: M.CONSUMED_INVALID })
  @IsNumber({}, { message: M.CONSUMED_INVALID })
  consumedKwh: number;
}

/** The decision on a driver's late cancellation request. */
@Strict()
export class CancellationDecisionDto {
  @ApiPropertyOptional({ maxLength: MAX_REASON_LENGTH })
  @MaxText(MAX_REASON_LENGTH, `Keep the note under ${MAX_REASON_LENGTH} characters.`)
  @IsString()
  @Trim()
  @Optional()
  note?: string;
}
