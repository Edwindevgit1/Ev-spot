import { Injectable } from "@nestjs/common";
import { InjectModel } from "@nestjs/mongoose";
import { isValidObjectId, type Model, Types } from "mongoose";
import type { NullableType } from "../../../../../utils/types/nullable.type";
import type { Message } from "../../../../domain/message";
import { type ClaimedNotice, MessageRepository, type NewMessage } from "../../message.repository";
import { MessageSchemaClass } from "../entities/message.schema";
import { MessageMapper } from "../mappers/message.mapper";

const isDuplicate = (e: unknown) => (e as { code?: number }).code === 11000;

@Injectable()
export class MessageDocumentRepository implements MessageRepository {
  constructor(@InjectModel(MessageSchemaClass.name) private readonly messageModel: Model<MessageSchemaClass>) {}

  async findSent(conversationId: string, senderId: string, clientMessageId: string): Promise<NullableType<Message>> {
    const found = await this.messageModel.findOne({ conversationId, senderId, clientMessageId }).lean<MessageSchemaClass>();
    return found ? MessageMapper.toDomain(found) : null;
  }

  async createOnce(data: NewMessage): Promise<Message> {
    try {
      return MessageMapper.toDomain(await this.messageModel.create({ ...data, notice: {} }));
    } catch (e) {
      if (!isDuplicate(e)) throw e;
      return (await this.findSent(data.conversationId, data.senderId, data.clientMessageId))!;
    }
  }

  async page(conversationId: string, limit: number, before?: string): Promise<{ messages: Message[]; hasMore: boolean }> {
    const older = before && isValidObjectId(before) ? { _id: { $lt: new Types.ObjectId(before) } } : {};
    const found = await this.messageModel
      .find({ conversationId, ...older })
      .sort({ _id: -1 })
      .limit(limit + 1)
      .lean<MessageSchemaClass[]>();
    return {
      messages: found
        .slice(0, limit)
        .reverse()
        .map((raw) => MessageMapper.toDomain(raw)),
      hasMore: found.length > limit,
    };
  }

  async isFirstUnread(message: Message): Promise<boolean> {
    return !(await this.messageModel.exists({ recipientId: message.recipientId, readAt: null, conversationId: message.conversationId, _id: { $lt: new Types.ObjectId(message.id) } }));
  }

  async unreadByConversation(userId: string): Promise<Map<string, number>> {
    const rows = await this.messageModel.aggregate<{ _id: Types.ObjectId; n: number }>([
      { $match: { recipientId: new Types.ObjectId(userId), readAt: null } },
      { $group: { _id: "$conversationId", n: { $sum: 1 } } },
    ]);
    return new Map(rows.map((r) => [r._id.toString(), r.n]));
  }

  async countUnread(userId: string): Promise<number> {
    return await this.messageModel.countDocuments({ recipientId: userId, readAt: null });
  }

  async markRead(conversationId: string, userId: string, now: Date): Promise<number> {
    return (await this.messageModel.updateMany({ recipientId: userId, readAt: null, conversationId }, { $set: { readAt: now } })).modifiedCount;
  }

  async claimNotice(now: Date, until: Date, messageId?: string): Promise<NullableType<ClaimedNotice>> {
    const found = await this.messageModel
      .findOneAndUpdate(
        { ...(messageId ? { _id: messageId } : {}), "notice.nextAttemptAt": { $lte: now } },
        { $set: { "notice.nextAttemptAt": until }, $inc: { "notice.attempts": 1 } },
        { sort: { "notice.nextAttemptAt": 1 }, returnDocument: "after" },
      )
      .lean<MessageSchemaClass>();
    return found ? { message: MessageMapper.toDomain(found), attempts: found.notice!.attempts } : null;
  }

  async noticeDelivered(messageId: string, at: Date): Promise<void> {
    await this.messageModel.updateOne({ _id: messageId }, { $set: { notifiedAt: at }, $unset: { notice: 1 } });
  }

  async dropNotice(messageId: string): Promise<void> {
    await this.messageModel.updateOne({ _id: messageId }, { $unset: { notice: 1 } });
  }

  async retryNotice(messageId: string, at: Date): Promise<void> {
    // Not one that is gone meanwhile: setting a time would bring it back.
    await this.messageModel.updateOne({ _id: messageId, notice: { $exists: true } }, { $set: { "notice.nextAttemptAt": at } });
  }
}
