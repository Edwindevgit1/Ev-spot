import { RESULTS_MAX_AGE_MS } from "../../agent/orchestration/references.js";
import type { IConversation } from "../models/conversation.model.js";
import type { IMessage } from "../models/message.model.js";
import type { AnyActionDTO } from "../../action/dtos/anyAction.dto.js";

/** GET /conversations/:id: the conversation, a page of messages, and its booking and walk-in actions (newest first: the live one, then recent ones). */
export interface ConversationDetailDTO {
  conversation: ConversationDTO;
  messages: MessageDTO[];
  actions: AnyActionDTO[];
}

export interface ConversationDTO {
  id: string;
  title: string;
  status: "active" | "closed";
  messageCount: number;
  createdAt: string;
  lastMessageAt: string;
  state: {
    resultsCount: number;
    resultsAt?: string;
    /**
     * When the latest station list stops being usable for "the second one" (resultsAt plus the same limit the reference
     * check applies, RESULTS_MAX_AGE_MS). null when there is no list. A time in the past means it has already expired.
     */
    resultsExpiresAt: string | null;
    selectedStation?: { stationId: string; name: string };
  };
}

export interface MessageDTO {
  id: string;
  role: "user" | "assistant";
  text: string;
  createdAt: string;
  inputMode?: "text" | "voice";
  status?: "processing" | "answered" | "failed";
  cards?: unknown[];
}

export interface TurnResponseDTO {
  conversation: ConversationDTO;
  userMessage: MessageDTO;
  assistantMessage: MessageDTO;
  outcome: "answered" | "clarification" | "fallback";
  /** true when this send was already answered and the stored answer is returned again. */
  replayed: boolean;
  meta: { llmCalls: number; toolCalls: { tool: string; ok: boolean }[]; retryUsed: boolean; stopReason?: string; latencyMs: number };
}

export const toConversationDTO = (c: IConversation): ConversationDTO => ({
  id: String(c._id),
  title: c.title,
  status: c.status,
  messageCount: c.messageCount,
  createdAt: c.createdAt.toISOString(),
  lastMessageAt: c.lastMessageAt.toISOString(),
  state: {
    resultsCount: c.state?.lastResults?.length ?? 0,
    ...(c.state?.lastResultsAt ? { resultsAt: c.state.lastResultsAt.toISOString() } : {}),
    resultsExpiresAt: c.state?.lastResults?.length && c.state.lastResultsAt ? new Date(c.state.lastResultsAt.getTime() + RESULTS_MAX_AGE_MS).toISOString() : null,
    ...(c.state?.selectedStation ? { selectedStation: { stationId: String(c.state.selectedStation.stationId), name: c.state.selectedStation.name } } : {}),
  },
});

export const toMessageDTO = (m: IMessage): MessageDTO => ({
  id: String(m._id),
  role: m.role,
  text: m.text,
  createdAt: m.createdAt.toISOString(),
  ...(m.role === "user" ? { inputMode: m.inputMode ?? "text", ...(m.status ? { status: m.status } : {}) } : {}),
  ...(m.role === "assistant" ? { cards: m.cards ?? [] } : {}),
});
