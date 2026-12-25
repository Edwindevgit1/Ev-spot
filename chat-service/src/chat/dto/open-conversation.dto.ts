import { ApiProperty } from "@nestjs/swagger";
import { IsIn, Matches } from "class-validator";
import { OBJECT_ID } from "../../utils/validators/patterns";
import { Strict } from "../../utils/validators/strict.decorator";
import { SESSION_KINDS, type SessionKind } from "../domain/conversation";

@Strict()
export class OpenConversationDto {
  @ApiProperty({ enum: SESSION_KINDS })
  @IsIn(SESSION_KINDS)
  kind: SessionKind;

  @ApiProperty({ example: "0123456789abcdef01234567", description: "The booking's or walk-in's id" })
  @Matches(OBJECT_ID, { message: "Not a valid id." })
  sessionId: string;
}
