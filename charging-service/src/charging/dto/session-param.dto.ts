import { ApiProperty } from "@nestjs/swagger";
import { IsIn, Matches } from "class-validator";
import { OBJECT_ID } from "../../utils/validators/patterns";
import { SESSION_KINDS, type SessionKind } from "../domain/charging-record";

/** The `:kind/:id` in an address. */
export class SessionParamDto {
  @ApiProperty({ enum: SESSION_KINDS })
  @IsIn(SESSION_KINDS)
  kind: SessionKind;

  @ApiProperty({ example: "0123456789abcdef01234567" })
  @Matches(OBJECT_ID, { message: "Not a valid id." })
  id: string;
}
