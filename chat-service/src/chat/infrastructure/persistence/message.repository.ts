import type { NullableType } from "../../../utils/types/nullable.type";
import type { Message } from "../../domain/message";

export type NewMessage = Pick<Message, "conversationId" | "senderId" | "recipientId" | "text" | "clientMessageId">;

export abstract class MessageRepository {
  abstract findSent(conversationId: string, senderId: string, clientMessageId: string): Promise<NullableType<Message>>;

  /** Stores the message once, however often it is sent. */
  abstract createOnce(data: NewMessage): Promise<Message>;

  /** The newest `limit` messages (older than `before`, when given), oldest first, and whether there are older ones. */
  abstract page(conversationId: string, limit: number, before?: string): Promise<{ messages: Message[]; hasMore: boolean }>;

  /** Is this the first message its recipient has not read in this conversation? */
  abstract isFirstUnread(message: Message): Promise<boolean>;

  /** How many messages this person has not read, per conversation id. */
  abstract unreadByConversation(userId: string): Promise<Map<string, number>>;

  abstract countUnread(userId: string): Promise<number>;

  /** Returns how many were marked. */
  abstract markRead(conversationId: string, userId: string, now: Date): Promise<number>;
}
