import { Prop, Schema, SchemaFactory } from "@nestjs/mongoose";
import { type HydratedDocument, Schema as MongooseSchema, type Types } from "mongoose";
import { MAX_MESSAGE_LENGTH } from "../../../../domain/message";

export type MessageSchemaDocument = HydratedDocument<MessageSchemaClass>;

/** The notice this message still owes its recipient: the outbox, written with the message in one step. */
@Schema({ _id: false })
export class PendingNoticeSchemaClass {
  @Prop({ type: Number, required: true, default: 0 })
  attempts: number;

  /** When it may be tried. While one worker has it, this is when its claim ends. */
  @Prop({ type: Date, required: true, default: () => new Date() })
  nextAttemptAt: Date;
}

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

  /** Removed once the notice is handed over, not needed, or given up on. */
  @Prop({ type: SchemaFactory.createForClass(PendingNoticeSchemaClass) })
  notice?: PendingNoticeSchemaClass;

  /** When the notification service (or RabbitMQ, which keeps it until then) took the notice. */
  @Prop({ type: Date })
  notifiedAt?: Date;

  createdAt: Date;
}

export const MessageSchema = SchemaFactory.createForClass(MessageSchemaClass);

MessageSchema.index({ conversationId: 1, senderId: 1, clientMessageId: 1 }, { unique: true });
MessageSchema.index({ conversationId: 1, _id: -1 });
// The relay looks for notices that are due. Only messages that still owe one are in this index.
MessageSchema.index({ "notice.nextAttemptAt": 1 }, { partialFilterExpression: { "notice.nextAttemptAt": { $exists: true } } });
// Unread messages are counted from the messages themselves, so the count cannot drift.
MessageSchema.index({ recipientId: 1, readAt: 1, conversationId: 1 });
