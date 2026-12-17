import type { z } from "zod";
import type { agentCardSchema, bookingActionSchema, chatActionSchema, conversationSchema, messageSchema, turnResponseSchema, walkInActionSchema } from "./services/agent.schemas";

export type { CardIssue, KnownCardType } from "./services/agent.schemas";

/** One of the driver's conversations with the assistant. */
export type AgentConversation = z.infer<typeof conversationSchema>;
/** A message, with its cards already checked: `cards` has only valid, known cards; `cardIssues` says what was left out. */
export type AgentMessage = z.infer<typeof messageSchema>;
/** The answer to one driver message. */
export type AgentTurn = z.infer<typeof turnResponseSchema>;
export type AgentCard = z.infer<typeof agentCardSchema>;
export type StationsCard = Extract<AgentCard, { type: "stations" }>;
export type AvailabilityCard = Extract<AgentCard, { type: "availability" }>;
export type SlotsCard = Extract<AgentCard, { type: "slots" }>;
export type ComparisonCard = Extract<AgentCard, { type: "comparison" }>;
export type VehicleCard = Extract<AgentCard, { type: "vehicle" }>;
export type VehicleRequiredCard = Extract<AgentCard, { type: "vehicle_required" }>;
export type LocationRequiredCard = Extract<AgentCard, { type: "location_required" }>;
export type AgentTurnOutcome = AgentTurn["outcome"];
/** A booking request (the agent service's pending action): what the booking card shows and the only source of its state. */
export type BookingAction = z.infer<typeof bookingActionSchema>;
export type BookingActionStatus = BookingAction["status"];
/** A walk-in request (charging now, no slot): what the walk-in card shows and the only source of its state. */
export type WalkInAction = z.infer<typeof walkInActionSchema>;
/** Either kind of request in a conversation. `kind` tells them apart; nothing else does. */
export type ChatAction = z.infer<typeof chatActionSchema>;

/** What the driver chose to ask for a walk-in: the station. The car is the map's selected car (added by the caller); who the driver is and every figure come from the server. */
export interface WalkInProposalInput {
  stationId: string;
}

/** What the driver picked on a slots card and confirmed in the battery form. Who the driver is and which car are added by the caller. */
export interface BookingProposalInput {
  stationId: string;
  chargerIndex: number;
  startsAt: string;
  /** The slots card's own date (YYYY-MM-DD), so the agent service checks the same day's list. */
  slotDate: string;
  socCurrent: number;
  socTarget: number;
}

/**
 * What the web app tells the agent with each message. Hints, not authority: the agent service checks the car and the
 * station with EV Spot, and who the driver is comes only from the session.
 * `selectedStationId` must always be stated: an id, or null when the map has no selected station (sent as an explicit null, which makes
 * the agent forget the earlier selection; see buildAgentContext).
 */
export interface AgentContextInput {
  selectedCarId: string | null;
  location: { lat: number; lng: number; accuracyM?: number } | null;
  selectedStationId: string | null;
}

/** The context as it goes over the wire (agent-service agentContextSchema). */
export interface AgentWireContext {
  selectedCarId?: string;
  selectedStationId?: string | null;
  location?: { lat: number; lng: number; accuracyM?: number };
}

/**
 * One message the driver is sending, with the complete request body it goes out with. Created once and deeply frozen: the
 * first send and every retry put exactly this payload on the wire, so the same `clientMessageId` always comes with the same
 * text, input mode and context (car, location, selected station or explicit null). The agent service answers a repeated
 * send from its stored answer instead of running it again, and that is only sound when the repeat is the same request.
 */
export interface MessageDraft {
  readonly clientMessageId: string;
  readonly text: string;
  readonly inputMode: "text" | "voice";
  /** The context captured when the message was written, in the agent service's own shape. `selectedStationId` is always present. */
  readonly context: Readonly<AgentWireContext>;
}

/** The error codes the agent service returns (agent-service/src/shared/constants/error_codes.py). */
export const AGENT_ERROR_CODES = {
  VALIDATION: "VALIDATION",
  BAD_JSON: "BAD_JSON",
  UNAUTHENTICATED: "UNAUTHENTICATED",
  FORBIDDEN: "FORBIDDEN",
  ACCOUNT_BLOCKED: "ACCOUNT_BLOCKED",
  RATE_LIMITED: "RATE_LIMITED",
  NOT_FOUND: "NOT_FOUND",
  UPSTREAM_UNAVAILABLE: "UPSTREAM_UNAVAILABLE",
  LLM_UNAVAILABLE: "LLM_UNAVAILABLE",
  NOT_READY: "NOT_READY",
  CONVERSATION_BUSY: "CONVERSATION_BUSY",
  CONVERSATION_CLOSED: "CONVERSATION_CLOSED",
  TOO_MANY_CONVERSATIONS: "TOO_MANY_CONVERSATIONS",
  ACTION_IN_PROGRESS: "ACTION_IN_PROGRESS",
  ACTION_NOT_PENDING: "ACTION_NOT_PENDING",
  ACTION_CHANGED: "ACTION_CHANGED",
  SLOT_UNAVAILABLE: "SLOT_UNAVAILABLE",
  INTERNAL: "INTERNAL",
} as const;
export type AgentErrorCode = (typeof AGENT_ERROR_CODES)[keyof typeof AGENT_ERROR_CODES];
