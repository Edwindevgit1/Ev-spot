import { Types } from "mongoose";
import { MAX_RAW_ARGS_CHARS, ToolExecution } from "../models/toolExecution.model.js";
import { notExpired } from "../models/retention.js";

export interface ToolExecutionRecord {
  iteration: number;
  tool: string;
  argsRaw?: unknown;
  args?: unknown;
  normalizations: string[];
  ok: boolean;
  errorCode?: string;
  durationMs: number;
  resultDigest?: string;
}

/** The model's raw arguments are untrusted: kept only as far as MAX_RAW_ARGS_CHARS of JSON. */
const capRaw = (raw: unknown): unknown => {
  let text: string;
  try {
    text = JSON.stringify(raw) ?? "";
  } catch {
    return "[unserialisable]";
  }
  return text.length <= MAX_RAW_ARGS_CHARS ? raw : `${text.slice(0, MAX_RAW_ARGS_CHARS)}…`;
};

/** Tool records, always for one verified driver and one of their conversations. */
export class ToolExecutionRepository {
  async insertMany(driverId: string, conversationId: string, userMessageId: Types.ObjectId, records: ToolExecutionRecord[], expiresAt: Date): Promise<void> {
    if (records.length === 0) return;
    await ToolExecution.insertMany(
      records.map((r) => ({
        ...r,
        argsRaw: capRaw(r.argsRaw),
        resultDigest: r.resultDigest?.slice(0, 2000),
        driverId: new Types.ObjectId(driverId),
        conversationId: new Types.ObjectId(conversationId),
        userMessageId,
        expiresAt,
      })),
    );
  }

  async listForConversation(driverId: string, conversationId: string, now = new Date()) {
    return await ToolExecution.find({ driverId: new Types.ObjectId(driverId), conversationId: new Types.ObjectId(conversationId), ...notExpired(now) })
      .sort({ _id: 1 })
      .lean();
  }

  async extendRetention(driverId: string, conversationId: string, expiresAt: Date): Promise<void> {
    await ToolExecution.updateMany({ driverId: new Types.ObjectId(driverId), conversationId: new Types.ObjectId(conversationId) }, { $set: { expiresAt } });
  }

  async deleteForConversation(driverId: string, conversationId: string): Promise<void> {
    await ToolExecution.deleteMany({ driverId: new Types.ObjectId(driverId), conversationId: new Types.ObjectId(conversationId) });
  }
}
