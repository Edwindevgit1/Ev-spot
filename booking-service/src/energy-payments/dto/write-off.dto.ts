import { ApiProperty, ApiPropertyOptional } from "@nestjs/swagger";
import { STUCK_PAYMENT_MESSAGES as M } from "../../constants/messages";
import { Trim } from "../../utils/transformers";
import { MaxText, MinText } from "../../utils/validators/satisfies.validator";
import { Strict } from "../../utils/validators/strict.decorator";
import { SESSION_KINDS, type SessionKind } from "../domain/payable-session";

@Strict()
export class WriteOffDto {
  @ApiProperty({ minLength: 10, maxLength: 300 })
  @MaxText(300, M.REASON_SHORT_WRITE_OFF)
  @MinText(10, M.REASON_SHORT_WRITE_OFF)
  @Trim()
  reason: string;
}

export class WrittenOffSessionDto {
  @ApiProperty()
  id: string;

  @ApiProperty({ enum: SESSION_KINDS })
  kind: SessionKind;

  @ApiProperty({ example: "written_off" })
  status: string;

  @ApiPropertyOptional({ format: "date-time" })
  writtenOffAt?: string;
}

/** What a write-off answers with. */
export class WrittenOffDto {
  @ApiProperty({ type: WrittenOffSessionDto })
  session: WrittenOffSessionDto;
}
