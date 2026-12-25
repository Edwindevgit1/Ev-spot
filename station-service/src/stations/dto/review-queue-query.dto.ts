import { ApiPropertyOptional } from "@nestjs/swagger";
import { IsIn } from "class-validator";
import { STATION_MESSAGES } from "../../constants/messages";
import { Optional } from "../../utils/validators/optional.decorator";
import { REVIEW_STATUSES, type ReviewStatus } from "../domain/station";

export class ReviewQueueQueryDto {
  @ApiPropertyOptional({ enum: REVIEW_STATUSES })
  @IsIn(REVIEW_STATUSES, { message: STATION_MESSAGES.REVIEW_QUEUE_FILTER_INVALID })
  @Optional()
  status?: ReviewStatus;
}
