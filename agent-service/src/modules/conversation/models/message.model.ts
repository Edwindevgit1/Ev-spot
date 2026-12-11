import mongoose, { type Document, Schema, type Types } from "mongoose";

export const MESSAGE_ROLES = ["user", "assistant"] as const;
export type MessageRole = (typeof MESSAGE_ROLES)[number];
/** User messages only. processing: a turn is answering it. answered: it has a reply. failed: the turn ended without one (retry allowed). */
export const USER_MESSAGE_STATUSES = ["processing", "answered", "failed"] as const;
export type UserMessageStatus = (typeof USER_MESSAGE_STATUSES)[number];

export interface IMessage extends Document {
  conversationId: Types.ObjectId;
  driverId: Types.ObjectId;
  role: MessageRole;
  text: string;
  /** User messages: how it was entered. Voice later produces the same request. */
  inputMode?: "text" | "voice";
  /** User messages: the client's id for this send. Repeating it never creates a second message or a second answer. */
  clientMessageId?: string;
  status?: UserMessageStatus;
  /** Assistant messages: the user message this answers. Unique: one answer per question. */
  replyToMessageId?: Types.ObjectId;
  /** Assistant messages: the structured results shown with the reply, as they were when checked (a history, not a source of truth). */
  cards?: unknown[];
  /** Assistant messages: how the turn went (model, iterations, tools, timing, fallbacks). No message text, no credentials. */
  meta?: Record<string, unknown>;
  requestId?: string;
  expiresAt: Date;
  createdAt: Date;
}

/* Collection `agent_messages`. */
const messageSchema = new Schema<IMessage>(
  {
    conversationId: { type: Schema.Types.ObjectId, required: true },
    driverId: { type: Schema.Types.ObjectId, required: true },
    role: { type: String, enum: MESSAGE_ROLES, required: true },
    text: { type: String, required: true, maxlength: 8000 },
    inputMode: { type: String, enum: ["text", "voice"] },
    clientMessageId: { type: String, maxlength: 64 },
    status: { type: String, enum: USER_MESSAGE_STATUSES },
    replyToMessageId: { type: Schema.Types.ObjectId },
    cards: { type: [Schema.Types.Mixed], default: undefined },
    meta: { type: Schema.Types.Mixed },
    requestId: { type: String, maxlength: 64 },
    expiresAt: { type: Date, required: true },
  },
  { timestamps: { createdAt: true, updatedAt: false }, collection: "agent_messages" },
);
messageSchema.index({ driverId: 1, conversationId: 1, createdAt: 1 });
// A repeated send (same clientMessageId) is the same message, even when two arrive at once.
messageSchema.index({ conversationId: 1, clientMessageId: 1 }, { unique: true, partialFilterExpression: { clientMessageId: { $type: "string" } } });
// One answer per user message, even if two requests race to answer it.
messageSchema.index({ conversationId: 1, replyToMessageId: 1 }, { unique: true, partialFilterExpression: { replyToMessageId: { $type: "objectId" } } });
messageSchema.index({ expiresAt: 1 }, { expireAfterSeconds: 0 });

export const Message = mongoose.model<IMessage>("AgentMessage", messageSchema);
