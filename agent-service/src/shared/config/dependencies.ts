/*
 * Composition root. The only place that knows which concrete class implements which interface.
 */
import { createApp } from "../../app.js";
import { Orchestrator } from "../../modules/agent/orchestration/orchestrator.js";
import { SessionStatusReader } from "../../modules/agent/orchestration/sessionStatusReader.js";
import { createDriverTools } from "../../modules/agent/tools/index.js";
import { PendingActionRepository } from "../../modules/action/repositories/pendingAction.repository.js";
import { ApprovalService } from "../../modules/action/services/approval.service.js";
import { type ProposalReads, ProposalService } from "../../modules/action/services/proposal.service.js";
import type { WalkInProposalReads } from "../../modules/action/services/walkInCheck.js";
import type { DriverSession } from "../../modules/auth/session/DriverSession.js";
import { type WalkInApprovalApi, WalkInApprovalService } from "../../modules/action/services/walkInApproval.service.js";
import { WalkInProposalService } from "../../modules/action/services/walkInProposal.service.js";
import { type ReconcileApi, ReconcileService } from "../../modules/action/services/reconcile.service.js";
import { OwnerDecisionService } from "../../modules/action/services/ownerDecision.service.js";
import { ConversationRepository } from "../../modules/conversation/repositories/conversation.repository.js";
import { MessageRepository } from "../../modules/conversation/repositories/message.repository.js";
import { ToolExecutionRepository } from "../../modules/conversation/repositories/toolExecution.repository.js";
import { ConversationService } from "../../modules/conversation/services/conversation.service.js";
import { DriverAuthService } from "../../modules/auth/services/driverAuth.service.js";
import { EvSpotApi, type IEvSpotApi } from "../../modules/evspot/evspot.api.js";
import { EvSpotClient } from "../../modules/evspot/evspot.client.js";
import { databaseProbe, evspotProbe, llmProbe } from "../../modules/health/services/probes.js";
import { ReadinessService } from "../../modules/health/services/readiness.service.js";
import { OllamaProvider } from "../../modules/llm/providers/ollama.provider.js";
import { Logger } from "../utils/logger.js";
import { AgentDatabase } from "./db.js";
import { env } from "./env.js";

export const database = new AgentDatabase(env.MONGODB_URI);
export const evspotClient = new EvSpotClient(env.EVSPOT_API_URL, env.UPSTREAM_TIMEOUT_MS, env.AGENT_SERVICE_KEY);
/** The one EV Spot client. Only the approval service receives it whole; everything else gets a view with no booking write. */
const evspotApi = new EvSpotApi(evspotClient);
const only = <K extends keyof EvSpotApi>(...names: K[]): Pick<EvSpotApi, K> =>
  Object.fromEntries(names.map((n) => [n, (evspotApi[n] as (...a: unknown[]) => unknown).bind(evspotApi)])) as Pick<EvSpotApi, K>;
/** What the model's tools and the conversation service may call: reads only. */
export const readApi: IEvSpotApi = only("listCars", "nearbyStations", "chargerAvailability", "bookingSlots", "drivingRoute");
/** What proposals may call: the reads that check a booking. */
export const proposalApi: ProposalReads = only("listCars", "chargerAvailability", "bookingSlots", "bookingQuote", "walletBalance");
/** What walk-in proposals may call: the reads that check a walk-in request (the driver's cars, availability, their walk-ins). Never the write. */
export const walkInProposalApi: WalkInProposalReads = only("listCars", "chargerAvailability", "listWalkIns");
/** What walk-in approval may call: the same reads, and the walk-in write. Not given to proposals, tools or the booking services. */
export const walkInApprovalApi: WalkInApprovalApi = only("listCars", "chargerAvailability", "listWalkIns", "createWalkIn");
/** What reconciliation may call: list bookings, and close a request key. */
export const reconcileApi: ReconcileApi = only("listBookings", "closeBookingRequest");
export const driverTools = createDriverTools(readApi, Logger);
/** The status route's two reads (the driver's own bookings and walk-ins). Not a model tool: the model cannot reach them. */
const sessionReads = only("listBookings", "listWalkIns");
export const sessionStatusReader = new SessionStatusReader({ bookings: (c, r) => sessionReads.listBookings(c, r), walkIns: (c, r) => sessionReads.listWalkIns(c, r) }, Logger);
export const llmProvider = new OllamaProvider({
  baseUrl: env.OLLAMA_URL,
  model: env.OLLAMA_MODEL,
  timeoutMs: env.LLM_TIMEOUT_MS,
  numCtx: env.OLLAMA_NUM_CTX,
  maxReplyTokens: env.LLM_MAX_REPLY_TOKENS,
  keepAlive: env.OLLAMA_KEEP_ALIVE,
  temperature: env.LLM_TEMPERATURE,
});
export const driverAuth = new DriverAuthService(evspotClient, Logger);
export const readiness = new ReadinessService({ database: databaseProbe(database), evspotApi: evspotProbe(evspotClient), llm: llmProbe(llmProvider) }, env.READINESS_TIMEOUT_MS);

export const orchestrator = new Orchestrator(
  llmProvider,
  driverTools,
  { maxIterations: env.AGENT_MAX_ITERATIONS, maxToolCalls: env.AGENT_MAX_TOOL_CALLS, llmTimeoutMs: env.LLM_TIMEOUT_MS },
  Logger,
  Date.now,
  sessionStatusReader,
);
const pendingActions = new PendingActionRepository();
/** Reconciliation reads bookings and may close a request key; it is given no way to create a booking. */
const reconciler = new ReconcileService(pendingActions, reconcileApi, Logger);
/** The only service that creates bookings, on the driver's explicit approval (and the same-key retry of one). */
const approvalService = new ApprovalService(pendingActions, new ConversationRepository(), evspotApi, reconciler, Logger);
/** The only service that opens walk-ins, on the driver's explicit approval (and the same-key retry of one). */
export const walkInApprovals = new WalkInApprovalService(pendingActions, new ConversationRepository(), walkInApprovalApi, Logger);
/** Finds out whether the station rejected or cancelled a booking the agent sent. Reads the driver's bookings only. */
const ownerDecisions = new OwnerDecisionService(pendingActions, reconcileApi, Logger);
/** A conversation read settles an unknown outcome of either kind, each through its own service. */
const reconcilers = {
  reconcileConversation: async (driver: DriverSession, id: string, requestId?: string) => {
    await approvalService.reconcileConversation(driver, id, requestId);
    await walkInApprovals.reconcileConversation(driver, id, requestId);
  },
};
export const conversations = new ConversationService(
  new ConversationRepository(),
  new MessageRepository(),
  new ToolExecutionRepository(),
  pendingActions,
  orchestrator,
  readApi,
  { retentionDays: env.CONVERSATION_RETENTION_DAYS, historyMessages: env.AGENT_HISTORY_MESSAGES, turnTimeoutMs: env.AGENT_TURN_TIMEOUT_MS },
  Logger,
  Date.now,
  reconcilers,
  ownerDecisions,
);

/** Proposals read from EV Spot only; this service is given no way to create a booking. */
export const proposals = new ProposalService(pendingActions, new ConversationRepository(), proposalApi, { ttlSeconds: env.ACTION_TTL_SECONDS, retentionDays: env.CONVERSATION_RETENTION_DAYS }, Logger);

/** Walk-in proposals read from EV Spot only; this service is given no way to open a walk-in. */
export const walkInProposals = new WalkInProposalService(
  pendingActions,
  new ConversationRepository(),
  walkInProposalApi,
  { ttlSeconds: env.ACTION_TTL_SECONDS, retentionDays: env.CONVERSATION_RETENTION_DAYS },
  Logger,
);

export const approvals = approvalService;

export const buildApp = () =>
  createApp({
    driverAuth,
    readiness,
    conversations,
    actions: { proposals, approvals, walkInProposals, walkInApprovals },
    turnsPerMinute: env.AGENT_TURNS_PER_MINUTE,
    trustProxy: env.trustProxy,
    rateLimits: !env.isTest,
  });
