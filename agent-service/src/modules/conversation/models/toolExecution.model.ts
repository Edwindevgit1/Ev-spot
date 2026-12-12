import mongoose, { type Document, Schema, type Types } from "mongoose";

/** Longest JSON kept for the model's raw arguments. They are untrusted and only kept for diagnosis. */
export const MAX_RAW_ARGS_CHARS = 2000;

export interface IToolExecution extends Document {
  conversationId: Types.ObjectId;
  driverId: Types.ObjectId;
  /** The user message whose turn ran this tool. */
  userMessageId: Types.ObjectId;
  /** The model call that asked for it, counted from 1. 0: read without a model call (status questions, slot follow-ups). */
  iteration: number;
  tool: string;
  /** What the model sent, cut to MAX_RAW_ARGS_CHARS. */
  argsRaw?: unknown;
  /** What was run: after formatting fixes, validation and reference resolution. Absent when the call never ran. */
  args?: unknown;
  /** Formatting fixes applied, e.g. "maxDistanceKm: 0 removed (means no limit)". */
  normalizations: string[];
  ok: boolean;
  errorCode?: string;
  durationMs: number;
  /** A short, safe summary of the result. Full results are not stored. */
  resultDigest?: string;
  expiresAt: Date;
  createdAt: Date;
}

/* Collection `agent_tool_executions`. */
const toolExecutionSchema = new Schema<IToolExecution>(
  {
    conversationId: { type: Schema.Types.ObjectId, required: true },
    driverId: { type: Schema.Types.ObjectId, required: true },
    userMessageId: { type: Schema.Types.ObjectId, required: true },
    iteration: { type: Number, required: true, min: 0 },
    tool: { type: String, required: true, maxlength: 64 },
    argsRaw: { type: Schema.Types.Mixed },
    args: { type: Schema.Types.Mixed },
    normalizations: { type: [String], default: [] },
    ok: { type: Boolean, required: true },
    errorCode: { type: String, maxlength: 64 },
    durationMs: { type: Number, required: true, min: 0 },
    resultDigest: { type: String, maxlength: 2000 },
    expiresAt: { type: Date, required: true },
  },
  { timestamps: { createdAt: true, updatedAt: false }, collection: "agent_tool_executions" },
);
toolExecutionSchema.index({ driverId: 1, conversationId: 1, createdAt: 1 });
toolExecutionSchema.index({ expiresAt: 1 }, { expireAfterSeconds: 0 });

export const ToolExecution = mongoose.model<IToolExecution>("AgentToolExecution", toolExecutionSchema);
