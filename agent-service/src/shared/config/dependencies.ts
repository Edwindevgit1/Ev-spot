/*
 * Composition root. The only place that knows which concrete class implements which interface.
 */
import { createApp } from "../../app.js";
import { Orchestrator } from "../../modules/agent/orchestration/orchestrator.js";
import { createDriverTools } from "../../modules/agent/tools/index.js";
import { PendingActionRepository } from "../../modules/action/repositories/pendingAction.repository.js";
import { ApprovalService } from "../../modules/action/services/approval.service.js";
import { type ProposalReads, ProposalService } from "../../modules/action/services/proposal.service.js";
import { type ReconcileApi, ReconcileService } from "../../modules/action/services/reconcile.service.js";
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
/** What reconciliation may call: list bookings, and close a request key. */
export const reconcileApi: ReconcileApi = only("listBookings", "closeBookingRequest");
export const driverTools = createDriverTools(readApi, Logger);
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

export const orchestrator = new Orchestrator(llmProvider, driverTools, { maxIterations: env.AGENT_MAX_ITERATIONS, maxToolCalls: env.AGENT_MAX_TOOL_CALLS, llmTimeoutMs: env.LLM_TIMEOUT_MS }, Logger);
const pendingActions = new PendingActionRepository();
/** Reconciliation reads bookings and may close a request key; it is given no way to create a booking. */
const reconciler = new ReconcileService(pendingActions, reconcileApi, Logger);
/** The only service that creates bookings, on the driver's explicit approval (and the same-key retry of one). */
const approvalService = new ApprovalService(pendingActions, new ConversationRepository(), evspotApi, reconciler, Logger);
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
  approvalService,
);

/** Proposals read from EV Spot only; this service is given no way to create a booking. */
export const proposals = new ProposalService(pendingActions, new ConversationRepository(), proposalApi, { ttlSeconds: env.ACTION_TTL_SECONDS, retentionDays: env.CONVERSATION_RETENTION_DAYS }, Logger);

export const approvals = approvalService;

export const buildApp = () =>
  createApp({ driverAuth, readiness, conversations, actions: { proposals, approvals }, turnsPerMinute: env.AGENT_TURNS_PER_MINUTE, trustProxy: env.trustProxy, rateLimits: !env.isTest });
