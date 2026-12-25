import { Conversation } from "../../../../domain/conversation";
import type { ConversationSchemaClass } from "../entities/conversation.schema";

export class ConversationMapper {
  static toDomain(raw: ConversationSchemaClass): Conversation {
    const conversation = new Conversation();
    conversation.id = raw._id.toString();
    conversation.kind = raw.kind;
    conversation.sessionId = raw.sessionId.toString();
    conversation.driverId = raw.driverId.toString();
    conversation.ownerId = raw.ownerId.toString();
    conversation.driverName = raw.driverName;
    conversation.stationName = raw.stationName;
    if (raw.lastMessage) {
      const { messageId, senderId, text, createdAt } = raw.lastMessage;
      conversation.lastMessage = { messageId: messageId.toString(), senderId: senderId.toString(), text, createdAt };
    }
    conversation.createdAt = raw.createdAt;
    conversation.updatedAt = raw.updatedAt;
    return conversation;
  }
}
