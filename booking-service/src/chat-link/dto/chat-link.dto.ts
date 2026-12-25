import { ApiProperty } from "@nestjs/swagger";
import { IsIn, Matches } from "class-validator";
import { SESSION_KINDS, type SessionKind } from "../../energy-payments/domain/payable-session";
import { OBJECT_ID } from "../../utils/validators/patterns";

export class ChatSessionQueryDto {
  @ApiProperty({ enum: SESSION_KINDS })
  @IsIn(SESSION_KINDS)
  kind: SessionKind;

  @ApiProperty()
  @Matches(OBJECT_ID, { message: "Not a valid id." })
  id: string;
}

export class ChatSessionDto {
  @ApiProperty({ enum: SESSION_KINDS })
  kind: SessionKind;

  @ApiProperty()
  id: string;

  @ApiProperty()
  driverId: string;

  @ApiProperty()
  ownerId: string;

  @ApiProperty()
  driverName: string;

  @ApiProperty()
  stationName: string;

  @ApiProperty({ description: "False once the session is over: its messages can still be read, but no more are sent" })
  open: boolean;
}

export class ChatSessionWrapperDto {
  @ApiProperty({ type: ChatSessionDto, nullable: true, description: "Null when there is no such session" })
  session: ChatSessionDto | null;
}
