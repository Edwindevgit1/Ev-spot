import { Types } from "mongoose";
import { type IMessage, Message } from "../models/message.model.js";
import { notExpired } from "../models/retention.js";

const isDuplicateKey = (e: unknown): boolean => (e as { code?: number }).code === 11000;

/** Messages, always for one verified driver and one of their conversations (checked by the caller first). */
export class MessageRepository {
  /**
   * The user message for this send, created once. A repeated send with the same clientMessageId returns the existing
   * message instead of a second one, including when two copies arrive at the same moment (unique index + retry).
   */
  async upsertUserMessage(
    driverId: string,
    conversationId: string,
    input: { clientMessageId: string; text: string; inputMode: "text" | "voice"; requestId: string; expiresAt: Date },
  ): Promise<{ message: IMessage; created: boolean }> {
    const filter = { driverId: new Types.ObjectId(driverId), conversationId: new Types.ObjectId(conversationId), clientMessageId: input.clientMessageId };
    for (let attempt = 0; attempt < 2; attempt++) {
      try {
        const res = await Message.findOneAndUpdate(
          filter,
          // The id is made here, like the reply's, so ids from this process sort in the order the messages were written.
          { $setOnInsert: { _id: new Types.ObjectId(), role: "user", text: input.text, inputMode: input.inputMode, status: "processing", requestId: input.requestId, expiresAt: input.expiresAt } },
          { upsert: true, returnDocument: "after", includeResultMetadata: true },
        );
        return { message: res.value!, created: !res.lastErrorObject?.updatedExisting };
      } catch (e) {
        if (!isDuplicateKey(e) || attempt === 1) throw e;
      }
    }
    throw new Error("unreachable");
  }

  async findByClientMessageId(driverId: string, conversationId: string, clientMessageId: string, now = new Date()): Promise<IMessage | null> {
    return await Message.findOne({ driverId: new Types.ObjectId(driverId), conversationId: new Types.ObjectId(conversationId), clientMessageId, ...notExpired(now) });
  }

  async findReplyTo(driverId: string, conversationId: string, userMessageId: Types.ObjectId, now = new Date()): Promise<IMessage | null> {
    return await Message.findOne({ driverId: new Types.ObjectId(driverId), conversationId: new Types.ObjectId(conversationId), replyToMessageId: userMessageId, ...notExpired(now) });
  }

  /** The reply to a user message. The unique index allows only one; a second insert fails with a duplicate-key error. */
  async insertAssistant(
    driverId: string,
    conversationId: string,
    input: { replyToMessageId?: Types.ObjectId; text: string; cards: unknown[]; meta: Record<string, unknown>; requestId: string; expiresAt: Date },
  ): Promise<IMessage> {
    return await Message.create({ driverId: new Types.ObjectId(driverId), conversationId: new Types.ObjectId(conversationId), role: "assistant", ...input });
  }

  async setUserStatus(driverId: string, conversationId: string, messageId: Types.ObjectId, status: "processing" | "answered" | "failed"): Promise<void> {
    await Message.updateOne({ _id: messageId, driverId: new Types.ObjectId(driverId), conversationId: new Types.ObjectId(conversationId), role: "user" }, { $set: { status } });
  }

  /** One page of a conversation, oldest first; `before` pages backwards. */
  async listPage(driverId: string, conversationId: string, limit: number, before?: string, now = new Date()): Promise<IMessage[]> {
    const q: Record<string, unknown> = { driverId: new Types.ObjectId(driverId), conversationId: new Types.ObjectId(conversationId), ...notExpired(now) };
    if (before && Types.ObjectId.isValid(before)) q._id = { $lt: new Types.ObjectId(before) };
    return (await Message.find(q).sort({ createdAt: -1, _id: -1 }).limit(limit)).reverse();
  }

  /** The last answered exchanges, oldest first, for the model's context. Failed or unanswered sends are left out. */
  async recentExchanges(driverId: string, conversationId: string, limit: number, now = new Date()): Promise<Pick<IMessage, "role" | "text">[]> {
    const rows = await Message.find(
      { driverId: new Types.ObjectId(driverId), conversationId: new Types.ObjectId(conversationId), ...notExpired(now), $or: [{ role: "assistant" }, { role: "user", status: "answered" }] },
      { role: 1, text: 1 },
    )
      .sort({ createdAt: -1, _id: -1 })
      .limit(limit)
      .lean();
    return rows.reverse();
  }

  async extendRetention(driverId: string, conversationId: string, expiresAt: Date): Promise<void> {
    await Message.updateMany({ driverId: new Types.ObjectId(driverId), conversationId: new Types.ObjectId(conversationId) }, { $set: { expiresAt } });
  }

  async deleteForConversation(driverId: string, conversationId: string): Promise<void> {
    await Message.deleteMany({ driverId: new Types.ObjectId(driverId), conversationId: new Types.ObjectId(conversationId) });
  }
}
