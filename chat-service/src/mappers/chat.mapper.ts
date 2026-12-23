import type { IConversationResponseDTO, IMessageResponseDTO } from "@/dtos/chat.dto";
import type { IConversation } from "@/models/conversation.model";
import type { IMessage } from "@/models/message.model";

export const toMessage = (m: IMessage): IMessageResponseDTO => ({
  id: m._id.toString(),
  conversationId: m.conversationId.toString(),
  senderId: m.senderId.toString(),
  text: m.text,
  clientMessageId: m.clientMessageId,
  createdAt: m.createdAt.toISOString(),
});

export function toConversation(c: IConversation, userId: string, unread: number): IConversationResponseDTO {
  const role = c.driverId.toString() === userId ? "driver" : "owner";
  return {
    id: c._id.toString(),
    kind: c.kind,
    sessionId: c.sessionId.toString(),
    role,
    title: role === "driver" ? c.stationName : c.driverName,
    stationName: c.stationName,
    ...(c.lastMessage ? { lastMessage: { text: c.lastMessage.text, mine: c.lastMessage.senderId.toString() === userId, createdAt: c.lastMessage.createdAt.toISOString() } } : {}),
    unread,
  };
}
