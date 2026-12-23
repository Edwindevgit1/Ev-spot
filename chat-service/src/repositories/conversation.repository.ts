import { isValidObjectId, Types } from "mongoose";
import { Conversation, type IConversation, type ILastMessage, type SessionKind } from "@/models/conversation.model";

export interface NewConversation {
  kind: SessionKind;
  sessionId: string;
  driverId: string;
  ownerId: string;
  driverName: string;
  stationName: string;
}

const isDuplicate = (e: unknown) => (e as { code?: number }).code === 11000;

export class ConversationRepository {
  /** The conversation about this session, made on first use. Two people opening it at once get the same one. */
  async findOrCreate(data: NewConversation): Promise<IConversation> {
    const where = { kind: data.kind, sessionId: new Types.ObjectId(data.sessionId) };
    try {
      return (await Conversation.findOneAndUpdate(where, { $setOnInsert: data }, { upsert: true, returnDocument: "after" }).lean<IConversation>())!;
    } catch (e) {
      if (!isDuplicate(e)) throw e;
      return (await Conversation.findOne(where).lean<IConversation>())!;
    }
  }

  /** Only for someone in it: anyone else gets null, as if there were no such conversation. */
  async findForParticipant(id: string, userId: string): Promise<IConversation | null> {
    if (!isValidObjectId(id)) return null;
    return await Conversation.findOne({ _id: id, $or: [{ driverId: userId }, { ownerId: userId }] }).lean<IConversation>();
  }

  /** This person's conversations that have a message, newest first. */
  async listForUser(userId: string, limit: number): Promise<IConversation[]> {
    return await Conversation.find({ $or: [{ driverId: userId }, { ownerId: userId }], lastMessage: { $exists: true } })
      .sort({ "lastMessage.createdAt": -1 })
      .limit(limit)
      .lean<IConversation[]>();
  }

  /** Records the newest message. An older one arriving late, or the same one again, changes nothing. */
  async setLastMessage(conversationId: Types.ObjectId, last: ILastMessage): Promise<void> {
    await Conversation.updateOne({ _id: conversationId, $or: [{ lastMessage: { $exists: false } }, { "lastMessage.messageId": { $lt: last.messageId } }] }, { $set: { lastMessage: last } });
  }
}
