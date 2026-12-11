import type { z } from "zod";
import { API_ROUTES } from "../../../constants/apiRoutes";
import api from "../../../services/api";
import type { ApiEnvelope } from "../../../types/auth.types";
import type {
  AgentContextInput,
  AgentConversation,
  AgentMessage,
  AgentTurn,
  AgentWireContext,
  BookingAction,
  BookingProposalInput,
  ChatAction,
  MessageDraft,
  WalkInAction,
  WalkInProposalInput,
} from "../types";
import {
  actionResponseSchema,
  approveResponseSchema,
  conversationCreatedSchema,
  conversationDetailSchema,
  conversationListSchema,
  turnResponseSchema,
  walkInActionResponseSchema,
  walkInApproveResponseSchema,
} from "./agent.schemas";

/*
 * The charging assistant's HTTP calls. Same client, same session cookies and X-Session-Role header as every other call
 * (services/api.ts); the agent service is reached through the /api/agent proxy. Errors are thrown as they are, like every
 * other service here, so pages use parseApiError. Answers are checked against their schemas; one that does not match is
 * an AgentContractError, never data.
 */

/** The longest message the agent service accepts (its MAX_MESSAGE_CHARS). */
export const MAX_MESSAGE_CHARS = 1000;

/**
 * How long one message may take. The agent service ends a turn after AGENT_TURN_TIMEOUT_MS (120 s by default), so this
 * waits that long plus a margin. If that setting is raised, raise this too.
 */
export const MESSAGE_TIMEOUT_MS = 130_000;

/** The message cannot be sent: it is empty or too long. Nothing was sent. */
export class AgentInputError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "AgentInputError";
  }
}

/** The agent service answered successfully, but not in the shape it promises. */
export class AgentContractError extends Error {
  readonly endpoint: string;
  readonly issues: string[];
  constructor(endpoint: string, issues: string[]) {
    super("The assistant sent an unexpected response.");
    this.name = "AgentContractError";
    this.endpoint = endpoint;
    this.issues = issues;
  }
}

function parseData<S extends z.ZodType>(endpoint: string, schema: S, envelope: ApiEnvelope<unknown> | undefined): z.output<S> {
  const parsed = schema.safeParse(envelope?.data);
  if (parsed.success) return parsed.data;
  throw new AgentContractError(
    endpoint,
    parsed.error.issues.slice(0, 5).map((i) => `${i.path.join(".") || "data"}: ${i.message}`),
  );
}

/* ---------------- conversations ---------------- */

export const listConversations = async (limit = 20): Promise<AgentConversation[]> => {
  const res = await api.get<ApiEnvelope<unknown>>(API_ROUTES.AGENT.CONVERSATIONS, { params: { limit } });
  return parseData("GET /conversations", conversationListSchema, res.data).conversations;
};

export const createConversation = async (): Promise<AgentConversation> => {
  const res = await api.post<ApiEnvelope<unknown>>(API_ROUTES.AGENT.CONVERSATIONS, {});
  return parseData("POST /conversations", conversationCreatedSchema, res.data).conversation;
};

/**
 * One conversation, a page (the latest 50) of its messages, oldest first, and its booking and walk-in requests. `before` is a message id,
 * to page backwards. Reading it also brings the booking requests up to date on the server (expiry, unknown outcomes).
 */
export const getConversation = async (id: string, options: { before?: string } = {}): Promise<{ conversation: AgentConversation; messages: AgentMessage[]; actions: ChatAction[] }> => {
  const res = await api.get<ApiEnvelope<unknown>>(API_ROUTES.AGENT.conversation(id), { params: options.before ? { before: options.before } : undefined });
  return parseData("GET /conversations/:id", conversationDetailSchema, res.data);
};

/** Deletes the conversation, its messages and its tool records at once. */
export const deleteConversation = async (id: string): Promise<void> => {
  await api.delete(API_ROUTES.AGENT.conversation(id));
};

/* ---------------- messages ---------------- */

/** A fresh message id: 8-64 letters, digits or dashes, as the agent service requires. */
export function newClientMessageId(): string {
  const c = globalThis.crypto;
  if (typeof c?.randomUUID === "function") return c.randomUUID();
  // randomUUID exists only in secure contexts (https or localhost); getRandomValues works anywhere, e.g. a LAN address in development.
  const b = c.getRandomValues(new Uint8Array(16));
  b[6] = (b[6]! & 0x0f) | 0x40;
  b[8] = (b[8]! & 0x3f) | 0x80;
  const h = Array.from(b, (x) => x.toString(16).padStart(2, "0")).join("");
  return `${h.slice(0, 8)}-${h.slice(8, 12)}-${h.slice(12, 16)}-${h.slice(16, 20)}-${h.slice(20)}`;
}

/** Freezes an object and everything inside it. */
function deepFreeze<T>(value: T): T {
  if (value && typeof value === "object" && !Object.isFrozen(value)) {
    Object.freeze(value);
    for (const v of Object.values(value)) deepFreeze(v);
  }
  return value;
}

/**
 * Makes a message ready to send: its id and its complete request payload, captured now and frozen. Call it once per message
 * the driver writes, with the map's context at that moment. Send the same draft again to retry; never make a new draft for a
 * retry, and never rebuild its context from the current map state.
 */
export function createMessageDraft(text: string, context: AgentContextInput, inputMode: "text" | "voice" = "text"): MessageDraft {
  const trimmed = text.trim();
  if (!trimmed) throw new AgentInputError("Type a message.");
  if (trimmed.length > MAX_MESSAGE_CHARS) throw new AgentInputError(`Keep it under ${MAX_MESSAGE_CHARS} characters.`);
  return deepFreeze({ clientMessageId: newClientMessageId(), text: trimmed, inputMode, context: buildAgentContext(context) });
}

/**
 * The context for a message, in the agent service's own shape. Nothing here is a fact about the driver: the car and the
 * station are checked with EV Spot, and the location only sets where distances are measured from.
 *
 * `selectedStationId` is always sent, with three meanings the agent service keeps apart:
 * - an id: that station is selected;
 * - null: the map has no selected station, so the agent forgets the earlier one;
 * - left out: no change (never produced here, because the caller must say which of the two it is).
 * The car and the location are only sent when known; there is nothing to clear for them.
 */
export function buildAgentContext(input: AgentContextInput): AgentWireContext {
  const context: AgentWireContext = {};
  if (input.selectedCarId) context.selectedCarId = input.selectedCarId;
  if (input.location && Number.isFinite(input.location.lat) && Number.isFinite(input.location.lng)) {
    const { lat, lng, accuracyM } = input.location;
    context.location = { lat, lng, ...(accuracyM !== undefined && Number.isFinite(accuracyM) ? { accuracyM } : {}) };
  }
  context.selectedStationId = input.selectedStationId || null;
  return context;
}

/**
 * Sends one message and waits for the answer. The body is the draft's own payload, so a retry (also the shared client's replay
 * after it refreshed an expired session) sends exactly what the first attempt sent, and the agent service returns the stored
 * answer (`replayed: true`) if it had already answered.
 */
export const sendMessage = async (conversationId: string, draft: MessageDraft, options: { signal?: AbortSignal } = {}): Promise<AgentTurn> => {
  const body = { text: draft.text, inputMode: draft.inputMode, clientMessageId: draft.clientMessageId, context: draft.context };
  const res = await api.post<ApiEnvelope<unknown>>(API_ROUTES.AGENT.messages(conversationId), body, { timeout: MESSAGE_TIMEOUT_MS, signal: options.signal });
  return parseData("POST /conversations/:id/messages", turnResponseSchema, res.data);
};

/* ---------------- booking requests ---------------- */

/**
 * Asks the agent service to prepare a booking request for the driver to review. Nothing is booked or paid: the service checks
 * the slot, the quote and the wallet with EV Spot as the driver, and stores a request that only the driver's Approve can send.
 * The body is only what the driver picked; prices and who the driver is are never sent.
 */
export const createBookingProposal = async (conversationId: string, input: BookingProposalInput & { selectedCarId: string }): Promise<BookingAction> => {
  const body = {
    stationId: input.stationId,
    chargerIndex: input.chargerIndex,
    startsAt: input.startsAt,
    slotDate: input.slotDate,
    socCurrent: input.socCurrent,
    socTarget: input.socTarget,
    selectedCarId: input.selectedCarId,
  };
  const res = await api.post<ApiEnvelope<unknown>>(API_ROUTES.AGENT.bookingProposals(conversationId), body);
  return parseData("POST /conversations/:id/booking-proposals", actionResponseSchema, res.data).action;
};

/**
 * The driver's Approve. Sends only the request's own `paramsHash`, exactly as the agent service gave it: the service books
 * what it stored, and refuses if the hash is not the one shown. A repeat returns the stored result (`replayed`).
 */
export const approveAction = async (conversationId: string, action: Pick<BookingAction, "id" | "paramsHash">): Promise<{ action: BookingAction; replayed: boolean; inProgress: boolean }> => {
  const res = await api.post<ApiEnvelope<unknown>>(API_ROUTES.AGENT.approveAction(conversationId, action.id), { paramsHash: action.paramsHash });
  const data = parseData("POST /conversations/:id/actions/:actionId/approve", approveResponseSchema, res.data);
  return { action: data.action, replayed: data.replayed ?? false, inProgress: data.inProgress ?? false };
};

/** The driver's Reject. Repeating it is harmless. */
export const rejectAction = async (conversationId: string, actionId: string): Promise<BookingAction> => {
  const res = await api.post<ApiEnvelope<unknown>>(API_ROUTES.AGENT.rejectAction(conversationId, actionId), {});
  return parseData("POST /conversations/:id/actions/:actionId/reject", actionResponseSchema, res.data).action;
};

/* ---------------- walk-in requests ---------------- */

/**
 * Asks the agent service to prepare a walk-in request for the driver to review. Nothing is requested or charged: the service
 * reads the station and the car from EV Spot as the driver and stores a request that only the driver's Approve can send. The
 * body is only the station and the car; every figure on the card, and who the driver is, comes from the server.
 */
export const createWalkInProposal = async (conversationId: string, input: WalkInProposalInput & { selectedCarId: string }): Promise<WalkInAction> => {
  const body = { stationId: input.stationId, selectedCarId: input.selectedCarId };
  const res = await api.post<ApiEnvelope<unknown>>(API_ROUTES.AGENT.walkInProposals(conversationId), body);
  return parseData("POST /conversations/:id/walk-in-proposals", walkInActionResponseSchema, res.data).action;
};

/** The driver's Approve of a walk-in request: only its own `paramsHash`, unchanged. A repeat returns the stored result (`replayed`). */
export const approveWalkInAction = async (conversationId: string, action: Pick<WalkInAction, "id" | "paramsHash">): Promise<{ action: WalkInAction; replayed: boolean; inProgress: boolean }> => {
  const res = await api.post<ApiEnvelope<unknown>>(API_ROUTES.AGENT.approveWalkIn(conversationId, action.id), { paramsHash: action.paramsHash });
  const data = parseData("POST /conversations/:id/walk-in-actions/:actionId/approve", walkInApproveResponseSchema, res.data);
  return { action: data.action, replayed: data.replayed ?? false, inProgress: data.inProgress ?? false };
};

/** The driver's Reject of a walk-in request. Repeating it is harmless. */
export const rejectWalkInAction = async (conversationId: string, actionId: string): Promise<WalkInAction> => {
  const res = await api.post<ApiEnvelope<unknown>>(API_ROUTES.AGENT.rejectWalkIn(conversationId, actionId), {});
  return parseData("POST /conversations/:id/walk-in-actions/:actionId/reject", walkInActionResponseSchema, res.data).action;
};
