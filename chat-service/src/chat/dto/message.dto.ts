import { ApiProperty } from "@nestjs/swagger";

export class MessageDto {
  @ApiProperty()
  id: string;

  @ApiProperty()
  conversationId: string;

  @ApiProperty()
  senderId: string;

  @ApiProperty()
  text: string;

  @ApiProperty()
  clientMessageId: string;

  @ApiProperty({ format: "date-time" })
  createdAt: string;
}

export class SentMessageDto {
  @ApiProperty({ type: MessageDto })
  message: MessageDto;
}
