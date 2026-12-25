import { Prop, Schema, SchemaFactory } from "@nestjs/mongoose";
import { type HydratedDocument, Schema as MongooseSchema, type Types } from "mongoose";
import { MAX_MESSAGE_LENGTH } from "../../../../domain/message";

export type MessageSchemaDocument = HydratedDocument<MessageSchemaClass>;

@Schema({ collection: "messages", timestamps: { createdAt: true, updatedAt: false } })
export class MessageSchemaClass {
  _id: Types.ObjectId;

  @Prop({ type: MongooseSchema.Types.ObjectId, required: true })
  conversationId: Types.ObjectId;

  @Prop({ type: MongooseSchema.Types.ObjectId, required: true })
  senderId: Types.ObjectId;

  @Prop({ type: MongooseSchema.Types.ObjectId, required: true })
  recipientId: Types.ObjectId;

  @Prop({ type: String, required: true, maxlength: MAX_MESSAGE_LENGTH })
  text: string;

  @Prop({ type: String, required: true, maxlength: 64 })
  clientMessageId: string;

  @Prop({ type: Date, default: null })
  readAt: Date | null;

  createdAt: Date;
}

export const MessageSchema = SchemaFactory.createForClass(MessageSchemaClass);

MessageSchema.index({ conversationId: 1, senderId: 1, clientMessageId: 1 }, { unique: true });
MessageSchema.index({ conversationId: 1, _id: -1 });
// Unread messages are counted from the messages themselves, so the count cannot drift.
MessageSchema.index({ recipientId: 1, readAt: 1, conversationId: 1 });
