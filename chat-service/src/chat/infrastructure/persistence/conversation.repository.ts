import type { NullableType } from "../../../utils/types/nullable.type";
import type { Conversation, LastMessage } from "../../domain/conversation";

export type NewConversation = Pick<Conversation, "kind" | "sessionId" | "driverId" | "ownerId" | "driverName" | "stationName">;

export abstract class ConversationRepository {
  /** The conversation about this session, made on first use. Two people opening it at once get the same one. */
  abstract findOrCreate(data: NewConversation): Promise<Conversation>;

  /** Only for someone in it: anyone else gets null, as if there were no such conversation. */
  abstract findForParticipant(id: string, userId: string): Promise<NullableType<Conversation>>;

  /** This person's conversations that have a message, newest first. */
  abstract listForUser(userId: string, limit: number): Promise<Conversation[]>;

  /** Records the newest message. An older one arriving late, or the same one again, changes nothing. */
  abstract setLastMessage(conversationId: Conversation["id"], last: LastMessage): Promise<void>;
}
