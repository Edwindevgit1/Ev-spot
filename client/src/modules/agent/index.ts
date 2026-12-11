/** The charging assistant's client side: the API foundation (4f-1), the conversation state (4f-2), the chat interface (4f-3), cards and map integration, and booking requests the driver reviews and approves (5f). */
export {
  AgentContractError,
  AgentInputError,
  approveAction,
  buildAgentContext,
  createBookingProposal,
  createConversation,
  createMessageDraft,
  deleteConversation,
  getConversation,
  listConversations,
  MAX_MESSAGE_CHARS,
  MESSAGE_TIMEOUT_MS,
  newClientMessageId,
  rejectAction,
  sendMessage,
} from "./services/agent.service";
export { AgentLauncher } from "./components/AgentLauncher";
export { AgentPanel, type AgentMapLink } from "./components/AgentPanel";
export { boundsOfPositions, recommendationsFromCard, useActiveRecommendations, withRecommendations, type ActiveRecommendations, type Recommendation } from "./lib/recommendations";
export { useAgent } from "./hooks/useAgent";
export type { ProposeResult, UseAgent, UseAgentOptions } from "./hooks/useAgent";
export { toAgentError } from "./hooks/agentErrors";
export type { AgentError, AgentErrorKind } from "./hooks/agentErrors";
export type { ChatMessage, CurrentResults } from "./hooks/agentReducer";
export { CARD_SCHEMAS, KNOWN_CARD_TYPES, parseCards } from "./services/agent.schemas";
export { AGENT_ERROR_CODES } from "./types";
export type {
  AgentCard,
  AgentContextInput,
  AgentConversation,
  AgentErrorCode,
  AgentMessage,
  AgentTurn,
  AgentTurnOutcome,
  AvailabilityCard,
  BookingAction,
  BookingActionStatus,
  BookingProposalInput,
  CardIssue,
  ComparisonCard,
  KnownCardType,
  LocationRequiredCard,
  MessageDraft,
  SlotsCard,
  StationsCard,
  VehicleCard,
  VehicleRequiredCard,
} from "./types";
