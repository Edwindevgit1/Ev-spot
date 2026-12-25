import { ApiProperty, ApiPropertyOptional } from "@nestjs/swagger";
import { SESSION_KINDS, type SessionKind } from "../domain/conversation";
import { MessageDto } from "./message.dto";

export class LastMessageDto {
  @ApiProperty()
  text: string;

  @ApiProperty()
  mine: boolean;

  @ApiProperty({ format: "date-time" })
  createdAt: string;
}

/** A conversation as one of its two people sees it. */
export class ConversationDto {
  @ApiProperty()
  id: string;

  @ApiProperty({ enum: SESSION_KINDS })
  kind: SessionKind;

  @ApiProperty()
  sessionId: string;

  @ApiProperty({ enum: ["driver", "owner"], description: "Which of the two the reader is" })
  role: "driver" | "owner";

  @ApiProperty({ description: "Who they are talking to: the driver reads the station's name, the owner the driver's" })
  title: string;

  @ApiProperty()
  stationName: string;

  @ApiPropertyOptional({ type: LastMessageDto })
  lastMessage?: LastMessageDto;

  @ApiProperty()
  unread: number;
}

export class OpenedConversationDto {
  @ApiProperty({ type: ConversationDto })
  conversation: ConversationDto;
}

export class ConversationListDto {
  @ApiProperty({ type: [ConversationDto] })
  conversations: ConversationDto[];

  @ApiProperty({ description: "Unread messages in all of them" })
  unread: number;
}

export class ConversationPageDto {
  @ApiProperty({ type: ConversationDto })
  conversation: ConversationDto;

  @ApiProperty({ type: [MessageDto] })
  messages: MessageDto[];

  @ApiProperty()
  hasMore: boolean;

  @ApiProperty({ type: Boolean, nullable: true, description: "Can more be sent? Null when the booking service cannot say just now" })
  open: boolean | null;
}

export class UnreadDto {
  @ApiProperty()
  unread: number;
}
