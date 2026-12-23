import { isValidObjectId, Types } from "mongoose";
import { type IMessage, Message } from "@/models/message.model";

export interface NewMessage {
  conversationId: Types.ObjectId;
  senderId: string;
  recipientId: string;
  text: string;
  clientMessageId: string;
}

const isDuplicate = (e: unknown) => (e as { code?: number }).code === 11000;

export class MessageRepository {
  async findSent(conversationId: Types.ObjectId, senderId: string, clientMessageId: string): Promise<IMessage | null> {
    return await Message.findOne({ conversationId, senderId, clientMessageId }).lean<IMessage>();
  }

  /** Stores the message once, however often it is sent. */
  async createOnce(data: NewMessage): Promise<IMessage> {
    try {
      return (await Message.create(data)).toObject() as IMessage;
    } catch (e) {
      if (!isDuplicate(e)) throw e;
      return (await this.findSent(data.conversationId, data.senderId, data.clientMessageId))!;
    }
  }

  /** The newest `limit` messages (older than `before`, when given), oldest first, and whether there are older ones. */
  async page(conversationId: Types.ObjectId, limit: number, before?: string): Promise<{ messages: IMessage[]; hasMore: boolean }> {
    const older = before && isValidObjectId(before) ? { _id: { $lt: new Types.ObjectId(before) } } : {};
    const found = await Message.find({ conversationId, ...older })
      .sort({ _id: -1 })
      .limit(limit + 1)
      .lean<IMessage[]>();
    return { messages: found.slice(0, limit).reverse(), hasMore: found.length > limit };
  }

  /** Is this the first message its recipient has not read in this conversation? */
  async isFirstUnread(message: IMessage): Promise<boolean> {
    return !(await Message.exists({ recipientId: message.recipientId, readAt: null, conversationId: message.conversationId, _id: { $lt: message._id } }));
  }

  /** How many messages this person has not read, per conversation id. */
  async unreadByConversation(userId: string): Promise<Map<string, number>> {
    const rows = await Message.aggregate<{ _id: Types.ObjectId; n: number }>([
      { $match: { recipientId: new Types.ObjectId(userId), readAt: null } },
      { $group: { _id: "$conversationId", n: { $sum: 1 } } },
    ]);
    return new Map(rows.map((r) => [r._id.toString(), r.n]));
  }

  async countUnread(userId: string): Promise<number> {
    return await Message.countDocuments({ recipientId: userId, readAt: null });
  }

  /** Returns how many were marked. */
  async markRead(conversationId: Types.ObjectId, userId: string, now: Date): Promise<number> {
    return (await Message.updateMany({ recipientId: userId, readAt: null, conversationId }, { $set: { readAt: now } })).modifiedCount;
  }
}
