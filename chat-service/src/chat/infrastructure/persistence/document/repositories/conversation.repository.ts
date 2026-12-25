import { Injectable } from "@nestjs/common";
import { InjectModel } from "@nestjs/mongoose";
import { isValidObjectId, type Model, Types } from "mongoose";
import type { NullableType } from "../../../../../utils/types/nullable.type";
import type { Conversation, LastMessage } from "../../../../domain/conversation";
import { ConversationRepository, type NewConversation } from "../../conversation.repository";
import { ConversationSchemaClass } from "../entities/conversation.schema";
import { ConversationMapper } from "../mappers/conversation.mapper";

const isDuplicate = (e: unknown) => (e as { code?: number }).code === 11000;

@Injectable()
export class ConversationDocumentRepository implements ConversationRepository {
  constructor(@InjectModel(ConversationSchemaClass.name) private readonly conversationModel: Model<ConversationSchemaClass>) {}

  async findOrCreate(data: NewConversation): Promise<Conversation> {
    const where = { kind: data.kind, sessionId: new Types.ObjectId(data.sessionId) };
    try {
      return ConversationMapper.toDomain((await this.conversationModel.findOneAndUpdate(where, { $setOnInsert: data }, { upsert: true, returnDocument: "after" }).lean<ConversationSchemaClass>())!);
    } catch (e) {
      if (!isDuplicate(e)) throw e;
      return ConversationMapper.toDomain((await this.conversationModel.findOne(where).lean<ConversationSchemaClass>())!);
    }
  }

  async findForParticipant(id: string, userId: string): Promise<NullableType<Conversation>> {
    if (!isValidObjectId(id)) return null;
    const found = await this.conversationModel.findOne({ _id: id, $or: [{ driverId: userId }, { ownerId: userId }] }).lean<ConversationSchemaClass>();
    return found ? ConversationMapper.toDomain(found) : null;
  }

  async listForUser(userId: string, limit: number): Promise<Conversation[]> {
    const found = await this.conversationModel
      .find({ $or: [{ driverId: userId }, { ownerId: userId }], lastMessage: { $exists: true } })
      .sort({ "lastMessage.createdAt": -1 })
      .limit(limit)
      .lean<ConversationSchemaClass[]>();
    return found.map((raw) => ConversationMapper.toDomain(raw));
  }

  async setLastMessage(conversationId: Conversation["id"], last: LastMessage): Promise<void> {
    const messageId = new Types.ObjectId(last.messageId);
    await this.conversationModel.updateOne(
      { _id: conversationId, $or: [{ lastMessage: { $exists: false } }, { "lastMessage.messageId": { $lt: messageId } }] },
      { $set: { lastMessage: { ...last, messageId } } },
    );
  }
}
