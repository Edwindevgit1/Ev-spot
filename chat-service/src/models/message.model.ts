import { Schema, type Types } from "mongoose";
import { defineModel } from "@/utils/defineModel";

export const MAX_MESSAGE_LENGTH = 1000;

export interface IMessage {
  _id: Types.ObjectId;
  conversationId: Types.ObjectId;
  senderId: Types.ObjectId;
  recipientId: Types.ObjectId;
  text: string;
  /** The sender's own id for this message: sending it again stores nothing new. */
  clientMessageId: string;
  /** When the recipient saw it. Null until then. */
  readAt: Date | null;
  createdAt: Date;
}

const messageSchema = new Schema<IMessage>(
  {
    conversationId: { type: Schema.Types.ObjectId, required: true },
    senderId: { type: Schema.Types.ObjectId, required: true },
    recipientId: { type: Schema.Types.ObjectId, required: true },
    text: { type: String, required: true, maxlength: MAX_MESSAGE_LENGTH },
    clientMessageId: { type: String, required: true, maxlength: 64 },
    readAt: { type: Date, default: null },
  },
  { timestamps: { createdAt: true, updatedAt: false } },
);

messageSchema.index({ conversationId: 1, senderId: 1, clientMessageId: 1 }, { unique: true });
messageSchema.index({ conversationId: 1, _id: -1 });
// Unread messages are counted from the messages themselves, so the count cannot drift.
messageSchema.index({ recipientId: 1, readAt: 1, conversationId: 1 });

export const Message = defineModel<IMessage>("Message", messageSchema);
