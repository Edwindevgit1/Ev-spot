import { Message } from "../../../../domain/message";
import type { MessageSchemaClass } from "../entities/message.schema";

export class MessageMapper {
  static toDomain(raw: MessageSchemaClass): Message {
    const message = new Message();
    message.id = raw._id.toString();
    message.conversationId = raw.conversationId.toString();
    message.senderId = raw.senderId.toString();
    message.recipientId = raw.recipientId.toString();
    message.text = raw.text;
    message.clientMessageId = raw.clientMessageId;
    message.readAt = raw.readAt;
    message.createdAt = raw.createdAt;
    return message;
  }
}
