import { ApiProperty, ApiPropertyOptional } from "@nestjs/swagger";
import { IsString, Matches } from "class-validator";
import { Trim } from "../../utils/transformers";
import { Optional } from "../../utils/validators/optional.decorator";
import { ISO_DATE_TIME, OBJECT_ID } from "../../utils/validators/patterns";
import { MaxText, MinText } from "../../utils/validators/satisfies.validator";

/** From another service: one notice for one person. */
export class CreateNotificationDto {
  @ApiProperty({ minLength: 1, maxLength: 64, description: "The sender's own id for this notice: sending it again stores nothing new" })
  @MaxText(64)
  @MinText(1)
  @IsString()
  key: string;

  @ApiProperty({ example: "0123456789abcdef01234567" })
  @Matches(OBJECT_ID, { message: "userId must be an account id." })
  userId: string;

  @ApiProperty({ example: "Booking confirmed", minLength: 1, maxLength: 120 })
  @MaxText(120)
  @MinText(1)
  @IsString()
  @Trim()
  title: string;

  @ApiProperty({ example: "See you at 3:00 pm.", minLength: 1, maxLength: 500 })
  @MaxText(500)
  @MinText(1)
  @IsString()
  @Trim()
  body: string;

  @ApiPropertyOptional({ format: "date-time", description: "When the sender decided to send it, so that one that waited in an outbox is shown in its real place" })
  @Matches(ISO_DATE_TIME, { message: "createdAt must be a UTC date and time" })
  @Optional()
  createdAt?: string;
}
