import type { Conversation } from "./domain/conversation";
import type { Message } from "./domain/message";
import type { ConversationDto } from "./dto/conversation.dto";
import type { MessageDto } from "./dto/message.dto";

export const toMessageDto = ({ id, conversationId, senderId, text, clientMessageId, createdAt }: Message): MessageDto => ({
  id,
  conversationId,
  senderId,
  text,
  clientMessageId,
  createdAt: createdAt.toISOString(),
});

export function toConversationDto(c: Conversation, userId: string, unread: number): ConversationDto {
  const role = c.driverId === userId ? "driver" : "owner";
  return {
    id: c.id,
    kind: c.kind,
    sessionId: c.sessionId,
    role,
    title: role === "driver" ? c.stationName : c.driverName,
    stationName: c.stationName,
    ...(c.lastMessage ? { lastMessage: { text: c.lastMessage.text, mine: c.lastMessage.senderId === userId, createdAt: c.lastMessage.createdAt.toISOString() } } : {}),
    unread,
  };
}
