import mongoose, { type Document, Schema, type Types } from "mongoose";
import { MAX_REMEMBERED_RESULTS } from "./retention.js";

/** active: open for turns. closed: reached the message limit; readable, but the driver starts a new conversation. */
export const CONVERSATION_STATUSES = ["active", "closed"] as const;
export type ConversationStatus = (typeof CONVERSATION_STATUSES)[number];

/** One station of the latest list shown to the driver, so "the second one" can be resolved. A reference, not station data. */
export interface IResultRef {
  position: number;
  stationId: Types.ObjectId;
  name: string;
}

/** What the conversation refers to. Only ids and display names: every fact is fetched from EV Spot again when needed. */
export interface IConversationState {
  lastResults: IResultRef[];
  lastResultsAt?: Date;
  /** The station the driver selected on the map (checked against EV Spot when it was set). */
  selectedStation?: { stationId: Types.ObjectId; name: string; selectedAt: Date };
  /** The free slots last shown, so a follow-up ("and tomorrow?") can mean the same station and day. */
  lastSlots?: { stationId: Types.ObjectId; name: string; date: string; at: Date; chargerIndex?: number; fromMinute?: number; toMinute?: number; coversMinute?: number; listedChargers?: number[] };
  /** A slot lookup waiting for the driver to say what they meant (am or pm, a charger or their car). */
  pendingSlots?: {
    stationId?: Types.ObjectId;
    name: string;
    date: string;
    text: string;
    continuing: boolean;
    ask: "charger" | "meridiem" | "vague" | "station";
    charger?: number;
    answeredCharger?: string;
    skipped?: number;
    selectedId?: Types.ObjectId;
    at: Date;
  };
}

export interface IConversation extends Document {
  /** The verified driver (EV Spot account id). Every query is scoped by it. */
  driverId: Types.ObjectId;
  status: ConversationStatus;
  title: string;
  state: IConversationState;
  /** Held by the one request running a turn. Expires on its own if that request dies. */
  turnLock?: { requestId: string; until: Date };
  messageCount: number;
  lastMessageAt: Date;
  /** TTL: removed by MongoDB some time after this. Reads treat it as gone from this moment. */
  expiresAt: Date;
  createdAt: Date;
  updatedAt: Date;
}

const resultRef = new Schema<IResultRef>(
  { position: { type: Number, required: true, min: 1 }, stationId: { type: Schema.Types.ObjectId, required: true }, name: { type: String, required: true, maxlength: 80 } },
  { _id: false },
);

/* Collection `agent_conversations`, in the agent's own database. */
const conversationSchema = new Schema<IConversation>(
  {
    driverId: { type: Schema.Types.ObjectId, required: true },
    status: { type: String, enum: CONVERSATION_STATUSES, default: "active" },
    title: { type: String, default: "New conversation", maxlength: 80 },
    state: {
      lastResults: { type: [resultRef], default: [], validate: (v: unknown[]) => v.length <= MAX_REMEMBERED_RESULTS },
      lastResultsAt: { type: Date },
      selectedStation: {
        type: new Schema(
          { stationId: { type: Schema.Types.ObjectId, required: true }, name: { type: String, required: true, maxlength: 80 }, selectedAt: { type: Date, required: true } },
          { _id: false },
        ),
      },
      pendingSlots: {
        type: new Schema(
          {
            stationId: { type: Schema.Types.ObjectId },
            name: { type: String, default: "", maxlength: 80 },
            date: { type: String, required: true, maxlength: 10 },
            text: { type: String, default: "", maxlength: 300 },
            continuing: { type: Boolean, required: true },
            ask: { type: String, required: true, enum: ["charger", "meridiem", "vague", "station"] },
            charger: { type: Number, min: 1, max: 21 },
            answeredCharger: { type: String, maxlength: 4 },
            skipped: { type: Number, min: 0, max: 2 },
            selectedId: { type: Schema.Types.ObjectId },
            at: { type: Date, required: true },
          },
          { _id: false },
        ),
      },
      lastSlots: {
        type: new Schema(
          {
            stationId: { type: Schema.Types.ObjectId, required: true },
            name: { type: String, default: "", maxlength: 80 },
            date: { type: String, required: true, maxlength: 10 },
            at: { type: Date, required: true },
            chargerIndex: { type: Number, min: 0, max: 20 },
            fromMinute: { type: Number, min: 0, max: 1500 },
            toMinute: { type: Number, min: 0, max: 1500 },
            coversMinute: { type: Number, min: 0, max: 1500 },
            listedChargers: { type: [Number], default: undefined },
          },
          { _id: false },
        ),
      },
    },
    turnLock: { type: new Schema({ requestId: { type: String, required: true }, until: { type: Date, required: true } }, { _id: false }) },
    messageCount: { type: Number, default: 0, min: 0 },
    lastMessageAt: { type: Date, required: true },
    expiresAt: { type: Date, required: true },
  },
  { timestamps: true, collection: "agent_conversations" },
);
conversationSchema.index({ driverId: 1, lastMessageAt: -1 });
conversationSchema.index({ expiresAt: 1 }, { expireAfterSeconds: 0 });

export const Conversation = mongoose.model<IConversation>("AgentConversation", conversationSchema);
