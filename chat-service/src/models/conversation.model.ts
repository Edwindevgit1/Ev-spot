import { Schema, type Types } from "mongoose";
import { defineModel } from "@/utils/defineModel";

export const SESSION_KINDS = ["booking", "walk_in"] as const;
export type SessionKind = (typeof SESSION_KINDS)[number];

export interface ILastMessage {
  messageId: Types.ObjectId;
  senderId: Types.ObjectId;
  text: string;
  createdAt: Date;
}

/** The one conversation about one booking or walk-in, between its driver and the station's owner. */
export interface IConversation {
  _id: Types.ObjectId;
  kind: SessionKind;
  sessionId: Types.ObjectId;
  driverId: Types.ObjectId;
  ownerId: Types.ObjectId;
  /** Kept from when the conversation was opened, so the list needs no other service. */
  driverName: string;
  stationName: string;
  /** The newest message, for the list. Absent until one is sent. */
  lastMessage?: ILastMessage;
  createdAt: Date;
  updatedAt: Date;
}

const lastMessageSchema = new Schema<ILastMessage>(
  {
    messageId: { type: Schema.Types.ObjectId, required: true },
    senderId: { type: Schema.Types.ObjectId, required: true },
    text: { type: String, required: true, maxlength: 140 },
    createdAt: { type: Date, required: true },
  },
  { _id: false },
);

const conversationSchema = new Schema<IConversation>(
  {
    kind: { type: String, enum: SESSION_KINDS, required: true },
    sessionId: { type: Schema.Types.ObjectId, required: true },
    driverId: { type: Schema.Types.ObjectId, required: true },
    ownerId: { type: Schema.Types.ObjectId, required: true },
    driverName: { type: String, required: true },
    stationName: { type: String, required: true },
    lastMessage: { type: lastMessageSchema },
  },
  { timestamps: true },
);

// One conversation per booking or walk-in, whoever opens it first.
conversationSchema.index({ kind: 1, sessionId: 1 }, { unique: true });
conversationSchema.index({ driverId: 1, "lastMessage.createdAt": -1 });
conversationSchema.index({ ownerId: 1, "lastMessage.createdAt": -1 });

export const Conversation = defineModel<IConversation>("Conversation", conversationSchema);
