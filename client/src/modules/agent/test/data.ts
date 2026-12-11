/* Test data for the agent state tests: derived from the real captured responses (services/fixtures), parsed by the real schemas. */
import { AxiosError, type InternalAxiosRequestConfig } from "axios";
import { markShown } from "../../../utils/apiError";
import { toAgentError, type AgentError } from "../hooks/agentErrors";
import {
  actionResponseSchema,
  approveResponseSchema,
  conversationCreatedSchema,
  conversationDetailSchema,
  conversationListSchema,
  turnResponseSchema,
  walkInActionSchema,
} from "../services/agent.schemas";
import { fixture } from "../services/fixtures/load";
import type { AgentConversation, AgentMessage, AgentTurn, BookingAction, ChatAction, WalkInAction } from "../types";

const body = (name: string) => (fixture(name).body as { data: unknown }).data;

/** A conversation, based on the captured one. Ids are 24-hex like the server's. A lower number is a more recent conversation, like the server's newest-first list. */
export function conv(n: number, over: Partial<AgentConversation> = {}): AgentConversation {
  const base = conversationCreatedSchema.parse(body("conversation-create")).conversation;
  const id = n.toString(16).padStart(24, "0");
  return { ...base, id, title: `Conversation ${n}`, lastMessageAt: new Date(Date.UTC(2026, 11, 10, 6, 59 - n)).toISOString(), ...over };
}

export const captured = {
  list: () => conversationListSchema.parse(body("conversation-list")).conversations,
  detail: () => conversationDetailSchema.parse(body("conversation-get")),
};

/** A turn answered in the given conversation, based on a captured turn. `n` makes its message ids unique. */
export function turn(conversationId: string, n = 1, name = "turn-stations", over: { replayed?: boolean } = {}): AgentTurn {
  const t = turnResponseSchema.parse(body(name));
  const id = (k: number) => `${n.toString(16).padStart(8, "0")}${k.toString(16).padStart(16, "0")}`;
  return {
    ...t,
    replayed: over.replayed ?? t.replayed,
    conversation: { ...t.conversation, id: conversationId },
    userMessage: { ...t.userMessage, id: id(1) },
    assistantMessage: { ...t.assistantMessage, id: id(2) },
  };
}

/** `count` plain server messages (user, assistant, user, ...), oldest first, without cards, with ids that sort in order. */
export function messages(count: number, start = 1): AgentMessage[] {
  const t = turnResponseSchema.parse(body("turn-conversational"));
  return Array.from({ length: count }, (_, i) => {
    const k = start + i;
    const src = k % 2 === 1 ? t.userMessage : t.assistantMessage;
    return { ...src, id: k.toString(16).padStart(24, "0"), createdAt: new Date(Date.UTC(2026, 11, 10, 5, 0, k)).toISOString() };
  });
}

/** The error the shared client throws for a captured error response. */
export function apiError(name: string, headers: Record<string, string> = {}): AxiosError {
  const f = fixture(name);
  const config = { url: f.request.path, method: f.request.method.toLowerCase(), headers: {} } as InternalAxiosRequestConfig;
  const err = new AxiosError(`Request failed with status code ${f.status}`, "ERR_BAD_RESPONSE", config, null, { data: f.body, status: f.status, statusText: "", headers, config });
  // The shared client toasts network failures and 5xx answers once, and marks them.
  if (f.status >= 500) markShown(err);
  return err;
}
export const networkError = (): AxiosError => {
  const e = new AxiosError("Network Error", "ERR_NETWORK");
  markShown(e);
  return e;
};
export const timeoutError = (): AxiosError => new AxiosError("timeout of 130000ms exceeded", "ECONNABORTED");

/** The AgentError the state keeps for a captured error response. */
export const agentError = (name: string, headers: Record<string, string> = {}): AgentError => toAgentError(apiError(name, headers));

/** A promise settled from outside, to hold a request in flight. */
export function deferred<T>() {
  let resolve!: (v: T) => void;
  let reject!: (e: unknown) => void;
  const promise = new Promise<T>((res, rej) => {
    resolve = res;
    reject = rej;
  });
  return { promise, resolve, reject };
}

/**
 * A booking request from a captured response, parsed by the real schema: "action-propose" (proposed), "action-approve"
 * (succeeded), "action-reject", "action-approve-insufficient", "action-approve-slot-taken", "action-approve-details-changed",
 * "action-approve-unknown". `over` changes only what a test needs (id, status, times).
 */
export function bookingAction(name: string, over: Partial<BookingAction> = {}): BookingAction {
  const data = body(name);
  const a = name.startsWith("action-approve") ? approveResponseSchema.parse(data).action : actionResponseSchema.parse(data).action;
  return { ...a, ...over };
}

const bookings = (list: ChatAction[]): BookingAction[] => list.filter((a): a is BookingAction => a.kind === "booking");

/** The captured conversation reads with booking requests in them. */
export const capturedActions = {
  /** succeeded (after an unknown outcome), stale (details changed), stale (slot taken), failed (insufficient balance), superseded. */
  mixed: () => bookings(conversationDetailSchema.parse(body("conversation-get-actions")).actions),
  /** expired, superseded. */
  supersededExpired: () => bookings(conversationDetailSchema.parse(body("conversation-get-superseded-expired")).actions),
};

export const WALK_IN_NOTICE =
  "Approving sends a walk-in request to the station. Nothing is charged now. The station owner picks a charger and starts the session, and you pay the exact energy after charging. It is not confirmed until the owner accepts.";
export const WALK_IN_AVAILABILITY_NOTICE = "Availability is the owner's status and EV Spot's records of sessions and bookings, not a live reading from the charger.";
export const WALK_IN_SENT =
  "Request sent to the station. The owner still has to accept it and choose the charger, and sending it doesn't start charging. No booking fee is taken: you pay for the energy you use, after charging.";

/**
 * A walk-in request in the shape the agent service sends (agent-service walkInAction.dto.ts, wording included), parsed by the real
 * schema. The captured fixtures have no walk-in request, so this is built from the DTO; `over` changes only what a test needs.
 * Its approval deadline is an hour ahead, so it is live unless a test says otherwise.
 */
export function walkInAction(over: Partial<WalkInAction> = {}): WalkInAction {
  return walkInActionSchema.parse({
    id: "64b0000000000000000000a1",
    kind: "walk_in",
    status: "proposed",
    createdAt: new Date().toISOString(),
    expiresAt: new Date(Date.now() + 3_600_000).toISOString(),
    paramsHash: "ab".repeat(32),
    walkIn: {
      stationId: "64b0000000000000000000b1",
      stationName: "Marine Drive Hub",
      stationCode: "MDH-01",
      carId: "64b0000000000000000000c1",
      carLabel: "Nexon (KL-07-AB-1)",
      carConnectorType: "CCS2",
      tariffPaisePerKwh: 1200,
      ownerReportedStatus: "available",
      chargers: { total: 3, recordedFree: 2, compatible: 2, recordedFreeCompatible: 1 },
      compatibleChargers: [
        { connectorType: "CCS2", powerKw: 50, current: "DC", recordedOccupancy: "free" },
        { connectorType: "CCS2", powerKw: 30, current: "DC", recordedOccupancy: "in_use" },
      ],
      checkedAt: new Date().toISOString(),
    },
    warnings: [],
    notice: WALK_IN_NOTICE,
    availabilityNotice: WALK_IN_AVAILABILITY_NOTICE,
    ...over,
  });
}

/** The same request once EV Spot made the walk-in (only ever `requested`). */
export const sentWalkIn = (over: Partial<WalkInAction> = {}): WalkInAction =>
  walkInAction({ status: "succeeded", result: { walkInId: "64b0000000000000000000d1", walkInStatus: "requested", requestedAt: new Date().toISOString(), message: WALK_IN_SENT }, ...over });
