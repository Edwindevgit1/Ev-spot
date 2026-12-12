import type { ILogger } from "../../../shared/utils/logger.js";
import type { DriverSession } from "../../auth/session/DriverSession.js";
import type { ToolExecutionRecord } from "../../conversation/repositories/toolExecution.repository.js";
import { type ILlmProvider, LlmError, type LlmMessage, type LlmToolCall } from "../../llm/interfaces/ILlmProvider.js";
import type { ToolRegistry } from "../tools/registry.js";
import { fail, type ToolContext, type ToolResult } from "../tools/types.js";
import { beforeDeadline, withTurnDeadline } from "../../../shared/utils/turnDeadline.js";
import { type Card, cardsFor, shownStations } from "./cards.js";
import { modelToolByName, modelToolDefinitions, MODEL_TOOLS } from "./catalog.js";
import { guardModelSentence, internalDetail } from "./groundingGuard.js";
import { type ActionKindName, type ActionSummary, isActionStatusQuestion, statusText, typedReplyText, WALK_IN_TEMPLATES } from "./actionWording.js";
import {
  type ActionRequest,
  actionRequest,
  classifyMessage,
  detectListReferences,
  isBookReply,
  isDecisionReply,
  isWalkInCancelQuestion,
  namedCharger,
  planReferences,
  type ReferencePlan,
  sessionStatusQuestion,
} from "./intent.js";
import { normalizeArgs } from "./normalizeArgs.js";
import { buildMessages, CONVERSATIONAL_PROMPT } from "./prompt.js";
import { type Clarification, type RefState, RESULTS_MAX_AGE_MS } from "./references.js";
import { digestFor, replyFor, TEMPLATES } from "./replies.js";
import type { ExecutedTool, FindData, SlotsData } from "./results.js";
import { hasContext, isFollowUp, planSlotFollowUp, slotFollowUp } from "./followUps.js";
import type { SessionStatusReader } from "./sessionStatusReader.js";

export interface OrchestratorLimits {
  /** Model calls in one turn. */
  maxIterations: number;
  /** Tool calls run in one turn, in total. */
  maxToolCalls: number;
  /** Longest wait for one model call (also bounded by the turn's deadline). */
  llmTimeoutMs: number;
}

export interface TurnInput {
  /** The verified driver. Tools act with this driver's own credentials, nobody else's. */
  driver: DriverSession;
  requestId: string;
  userText: string;
  /** The web app's hints: the map's car and the driver's position. */
  context: { selectedCarId?: string; location?: { lat: number; lng: number } };
  /** This driver's conversation state. References resolve against it and nothing else. */
  state: RefState;
  history: { role: "user" | "assistant"; text: string }[];
  /** Epoch ms by which the turn must end. */
  deadline: number;
  /**
   * The conversation's live action (a booking or a walk-in), if any, read for this driver by the caller. Its kind and status
   * only: no id, hash or details, so nothing in a turn can act on it. While one is live, a typed "yes"/"no" gets fixed wording
   * for its kind (see run).
   */
  pendingAction?: { kind: ActionKindName; status: "proposed" | "approving" | "outcome_unknown" };
  /** The driver's latest action of either kind in any state, the same way (kind and status only), to answer "what happened to my request?". */
  latestAction?: ActionSummary;
}

export type StopReason = "clarification" | "retry_failed" | "terminal_error" | "repeated_call" | "tool_limit" | "iteration_limit" | "time_limit" | "llm_failed" | "truncated";

export interface TurnMeta {
  model: string;
  llmCalls: number;
  toolCalls: { tool: string; ok: boolean; errorCode?: string }[];
  retryUsed: boolean;
  /** Set when a retry was used: whether the model's next call was valid. */
  retrySucceeded?: boolean;
  normalizations: number;
  /** Why the model's own sentence was not used, when it was not. */
  guard?: string;
  /** Handled before the tool loop: refused, conversational (no tools offered), fixed wording, or a reference that needed the driver. */
  preRouted?:
    "refuse_scope" | "conversational" | "reference_clarification" | "action_card" | "action_status" | "session_status" | "nothing_to_book" | "walk_in_cancel" | "action_request" | "slots_follow_up";
  /** Stations the driver's message clearly referred to (positions of the latest list, and/or the map selection). */
  referencedStations?: { positions: number[]; selected: boolean };
  stopReason?: StopReason;
  latencyMs: number;
  llmMs: number;
  promptTokens: number;
  replyTokens: number;
}

export interface TurnResult {
  /** answered: a normal reply. clarification: the driver must say which station. fallback: fixed wording replaced the model's. */
  outcome: "answered" | "clarification" | "fallback";
  text: string;
  cards: Card[];
  state: RefState;
  toolRecords: ToolExecutionRecord[];
  /** The tool results of this turn, as returned (for checks such as the grounding evaluation). Not stored. */
  executed: ExecutedTool[];
  /** Set when the turn ended by asking the driver which station they mean. */
  clarification?: Clarification;
  meta: TurnMeta;
}

/** The turn cannot produce any answer. llm_unavailable: the model could not be used before any tool ran. session_expired: the driver must sign in again. */
export class TurnAbort extends Error {
  constructor(
    readonly kind: "llm_unavailable" | "session_expired",
    message: string,
  ) {
    super(message);
    this.name = "TurnAbort";
  }
}

/** Tool errors after which more tools cannot help: the driver has to act first. The reply says what to do. */
const TERMINAL = new Set(["NO_VEHICLES", "VEHICLE_SELECTION_REQUIRED", "VEHICLE_NOT_FOUND", "LOCATION_REQUIRED", "EVSPOT_UNAVAILABLE", "RATE_LIMITED", "TURN_TIMEOUT"]);
const ACTION_REQUEST_REPLIES: Record<ActionRequest, string> = {
  pay: TEMPLATES.HOW_TO_PAY,
  refund: TEMPLATES.HOW_TO_REFUND,
  cancel_booking: TEMPLATES.HOW_TO_CANCEL_BOOKING,
  cancel_walk_in: WALK_IN_TEMPLATES.HOW_TO_CANCEL,
  start_charging: TEMPLATES.HOW_TO_START_CHARGING,
  stop_charging: TEMPLATES.HOW_TO_STOP_CHARGING,
  wallet: TEMPLATES.HOW_TO_USE_WALLET,
};
/** A model call needs at least this much of the turn left. */
const MIN_LLM_BUDGET_MS = 2000;

const stable = (v: unknown): string =>
  JSON.stringify(v, (_k, val) => (val && typeof val === "object" && !Array.isArray(val) ? Object.fromEntries(Object.entries(val).sort(([a], [b]) => a.localeCompare(b))) : val));
const toolMessage = (name: string, content: string): LlmMessage => ({ role: "tool", toolName: name, content });
const cloneState = (s: RefState): RefState => ({
  lastResults: s.lastResults.map((r) => ({ ...r })),
  ...(s.lastResultsAt ? { lastResultsAt: new Date(s.lastResultsAt) } : {}),
  ...(s.selectedStation ? { selectedStation: { ...s.selectedStation } } : {}),
  ...(s.lastSlots ? { lastSlots: { ...s.lastSlots } } : {}),
});

/**
 * One driver turn: the model reads the message and picks tools; this code checks every call (allowlist, formatting fixes,
 * strict schema, references against this conversation only), runs the tools with the driver's own credentials, and
 * returns their results to the model. The model's final wording is used only if it carries no facts; the facts in the
 * reply are always built from the structured results. Every loop is bounded: model calls, tool calls, one retry, a
 * repeated identical call, and the turn's deadline.
 */
export class Orchestrator {
  constructor(
    private _llm: ILlmProvider,
    private _tools: ToolRegistry,
    private _limits: OrchestratorLimits,
    private _logger: ILogger,
    private _clock: () => number = Date.now,
    /** Reads the driver's own payment and charging status for the status route. Not a tool: the model cannot reach it. */
    private _sessions?: SessionStatusReader,
  ) {}

  /** One turn, ended by its deadline: a model call is given only the time left, and an EV Spot read still open then is cancelled. */
  run(input: TurnInput): Promise<TurnResult> {
    return withTurnDeadline(input.deadline - this._clock(), () => this.turn(input));
  }

  private async turn(input: TurnInput): Promise<TurnResult> {
    const started = this._clock();
    const state = cloneState(input.state);
    const meta: TurnMeta = { model: this._llm.model, llmCalls: 0, toolCalls: [], retryUsed: false, normalizations: 0, latencyMs: 0, llmMs: 0, promptTokens: 0, replyTokens: 0 };
    const done = (r: { outcome: TurnResult["outcome"]; text: string; clarification?: Clarification }): TurnResult => {
      meta.latencyMs = this._clock() - started;
      return { outcome: r.outcome, text: r.text, cards: [], state, toolRecords: [], executed: [], ...(r.clarification ? { clarification: r.clarification } : {}), meta };
    };

    // A typed answer to a request waiting for the driver ("yes", "book it", "confirm", "no"): fixed wording for its kind (the
    // booking card or the walk-in card), no model call, no state change. Only that card's Approve or Reject button, with the
    // request's hash, can act.
    if (input.pendingAction && isDecisionReply(input.userText)) {
      meta.preRouted = "action_card";
      return done({ outcome: "answered", text: typedReplyText(input.pendingAction) });
    }
    // "Book it" with no request open: nothing to answer and no tool can book, so say what the assistant can do. No model call:
    // the model has answered this with an unrelated lookup of the driver's car.
    if (!input.pendingAction && isBookReply(input.userText)) {
      meta.preRouted = "nothing_to_book";
      return done({ outcome: "fallback", text: TEMPLATES.CAPABILITIES });
    }
    // A question about how the driver's request is going: its real state in fixed wording. Read-only, no model, no tool.
    if (input.latestAction && isActionStatusQuestion(input.userText)) {
      meta.preRouted = "action_status";
      return done({ outcome: "answered", text: statusText(input.latestAction) });
    }

    // Messages that never need a tool are handled here: nothing in them can reach EV Spot.
    const kind = classifyMessage(input.userText);
    if (kind === "refuse_scope") {
      meta.preRouted = "refuse_scope";
      return done({ outcome: "answered", text: TEMPLATES.OUT_OF_SCOPE });
    }
    // A question about the driver's own payment or charging status: read from EV Spot and worded from the result, with no model
    // call and no model tool. While a request is still being decided, "how is my booking?" keeps meaning the request (above);
    // payment, amount and charging questions always mean the session. Nothing here can change anything: the reader only lists
    // the driver's own sessions.
    const statusQ = sessionStatusQuestion(input.userText);
    if (statusQ && (statusQ.specific || !(input.latestAction && isActionStatusQuestion(input.userText)))) return this.sessionStatus(input, statusQ.kind, state, meta, started);

    // Fixed answers with one right wording: no model call (its words would not be used) and no lookup.
    if (isWalkInCancelQuestion(input.userText)) {
      meta.preRouted = "walk_in_cancel";
      return done({ outcome: "answered", text: WALK_IN_TEMPLATES.HOW_TO_CANCEL });
    }
    const asked = actionRequest(input.userText);
    if (asked) {
      meta.preRouted = "action_request";
      return done({ outcome: "answered", text: ACTION_REQUEST_REPLIES[asked] });
    }

    // A day, time or station change to the slots last asked about has one meaning: looked up directly, with no model call.
    const follow = slotFollowUp(input.userText);
    const followPlan = follow ? planSlotFollowUp(follow, state, new Date(started)) : null;
    if (followPlan && "clarification" in followPlan) {
      meta.preRouted = "reference_clarification";
      return done({ outcome: "clarification", text: followPlan.clarification.message, clarification: followPlan.clarification });
    }
    if (followPlan) return this.slotsFollowUp(input, followPlan, state, meta, started);

    // Something to follow up on turns a message with no charging word into a task ("what about the other one?").
    if (kind === "conversational" && !(hasContext(state) && isFollowUp(input.userText))) {
      meta.preRouted = "conversational";
      return done(await this.conversational(input, meta));
    }

    // References to the latest list ("the second one", "all three") are read here, against this conversation only.
    const plan = planReferences(detectListReferences(input.userText), state, new Date(started), RESULTS_MAX_AGE_MS);
    if (plan?.problem) {
      meta.preRouted = "reference_clarification";
      const clarification: Clarification = { code: plan.problem.code, message: plan.problem.message, ...(plan.problem.values ? { values: plan.problem.values } : {}) };
      return done({ outcome: "clarification", text: clarification.message, clarification });
    }
    if (plan) meta.referencedStations = { positions: plan.positions, selected: plan.selected };
    const referenceHint = plan ? this.referenceHint(plan, state) : undefined;

    const messages = buildMessages({
      state,
      ctx: { hasCar: !!input.context.selectedCarId, hasLocation: !!input.context.location, ...(referenceHint ? { referenceHint } : {}) },
      history: input.history,
      userText: input.userText,
      now: new Date(started),
    });
    const defs = modelToolDefinitions();
    const executed: ExecutedTool[] = [];
    const records: ToolExecutionRecord[] = [];
    const seen = new Set<string>();
    const turnStartList = state.lastResults.map((r) => r.stationId).join(",");

    let finalText: string | null = null;
    let clarification: Clarification | null = null;
    let stop: StopReason | undefined;
    let awaitingRetry = false;

    while (!stop && finalText === null) {
      if (meta.llmCalls >= this._limits.maxIterations) {
        stop = "iteration_limit";
        break;
      }
      const remaining = input.deadline - this._clock();
      if (remaining < MIN_LLM_BUDGET_MS) {
        stop = "time_limit";
        break;
      }

      meta.llmCalls++;
      const callStarted = this._clock();
      let resp;
      try {
        resp = await this._llm.chat({ messages, tools: defs, timeoutMs: Math.min(this._limits.llmTimeoutMs, remaining) });
      } catch (e) {
        meta.llmMs += this._clock() - callStarted;
        if (!(e instanceof LlmError)) throw e;
        if (executed.length === 0) throw new TurnAbort("llm_unavailable", e.message);
        stop = "llm_failed";
        break;
      }
      meta.llmMs += this._clock() - callStarted;
      meta.promptTokens += resp.usage.promptTokens ?? 0;
      meta.replyTokens += resp.usage.replyTokens ?? 0;

      if (resp.toolCalls.length === 0) {
        if (awaitingRetry) meta.retrySucceeded = false;
        if (resp.truncated) stop = "truncated";
        else finalText = resp.content;
        break;
      }

      messages.push({ role: "assistant", content: resp.content, toolCalls: resp.toolCalls });
      let invalid = false;
      for (const call of resp.toolCalls) {
        // Every call that is handled (valid or not) counts towards the turn's limit.
        if (meta.toolCalls.length >= this._limits.maxToolCalls) {
          messages.push(toolMessage(String(call.name), "Skipped: the tool call limit for this turn was reached."));
          stop = "tool_limit";
          continue;
        }
        const r = await this.handleCall(call, meta.llmCalls, state, input, seen, executed, records, meta, plan, turnStartList);
        messages.push(toolMessage(String(call.name).slice(0, 64), r.message));
        if (r.kind === "invalid") invalid = true;
        if (r.kind === "clarification") clarification = r.clarification ?? null;
        if (r.kind === "terminal") stop = "terminal_error";
        if (r.kind === "repeated") stop = stop ?? "repeated_call";
        if (clarification) break;
      }
      if (clarification) {
        stop = "clarification";
        break;
      }
      if (invalid) {
        if (meta.retryUsed) {
          if (awaitingRetry) meta.retrySucceeded = false;
          stop = stop ?? "retry_failed";
          break;
        }
        meta.retryUsed = true;
        awaitingRetry = true;
        continue;
      }
      if (awaitingRetry) {
        meta.retrySucceeded = true;
        awaitingRetry = false;
      }
    }

    const result = this.compose(executed, finalText, clarification, stop, state, meta);
    meta.latencyMs = this._clock() - started;
    if (stop) meta.stopReason = stop;
    return { ...result, state, toolRecords: records, executed, ...(clarification ? { clarification } : {}), meta };
  }

  /** Answers a payment, charging or session status question from EV Spot's own record. No model is called. */
  private async sessionStatus(input: TurnInput, kind: "booking" | "walk-in" | undefined, state: RefState, meta: TurnMeta, started: number): Promise<TurnResult> {
    meta.preRouted = "session_status";
    const t0 = this._clock();
    const args = kind ? { kind } : {};
    const sessions = this._sessions;
    const res = sessions
      ? await beforeDeadline(
          () => sessions.read(input.driver, kind, input.requestId),
          () => ({ ok: false, code: "UNVERIFIED", reason: "turn_deadline" }) as const,
        )
      : ({ ok: false, code: "UNVERIFIED", reason: "not_configured" } as const);
    const durationMs = this._clock() - t0;
    if (!res.ok && res.code === "SESSION_EXPIRED") throw new TurnAbort("session_expired", res.reason);
    const exec: ExecutedTool = res.ok
      ? { tool: "get_session_status", args, ok: true, data: res.data, stationNames: {} }
      : { tool: "get_session_status", args, ok: false, error: { code: "EVSPOT_UNAVAILABLE", message: res.reason }, stationNames: {} };
    const record: ToolExecutionRecord = {
      iteration: 0,
      tool: "get_session_status",
      args,
      normalizations: [],
      ok: res.ok,
      ...(res.ok ? {} : { errorCode: res.code }),
      durationMs,
      resultDigest: digestFor(exec),
    };
    meta.toolCalls.push({ tool: "get_session_status", ok: res.ok, ...(res.ok ? {} : { errorCode: res.code }) });
    const composed = this.compose([exec], null, null, undefined, state, meta);
    meta.latencyMs = this._clock() - started;
    return { ...composed, state, toolRecords: [record], executed: [exec], meta };
  }

  /** Free slots for a follow-up: the same read the model's tool makes, with the station and day worked out from this conversation. */
  private async slotsFollowUp(input: TurnInput, plan: { stationId: string; name: string; date: string; time: boolean }, state: RefState, meta: TurnMeta, started: number): Promise<TurnResult> {
    meta.preRouted = "slots_follow_up";
    const args = { stationId: plan.stationId, date: plan.date };
    const t0 = this._clock();
    const result = await this.runTool("get_booking_slots", args, this.toolContext(input));
    const durationMs = this._clock() - t0;
    if (!result.ok && result.error.code === "SESSION_EXPIRED") throw new TurnAbort("session_expired", result.error.message);
    const stationNames = { [plan.stationId]: plan.name };
    const exec: ExecutedTool = result.ok
      ? { tool: "get_booking_slots", args, ok: true, data: result.data, stationNames }
      : { tool: "get_booking_slots", args, ok: false, error: result.error, stationNames };
    if (result.ok) this.rememberSlots(state, result.data as SlotsData, plan.name);
    const record: ToolExecutionRecord = {
      iteration: 0,
      tool: "get_booking_slots",
      args,
      normalizations: [],
      ok: result.ok,
      ...(result.ok ? {} : { errorCode: result.error.code }),
      durationMs,
      resultDigest: digestFor(exec),
    };
    meta.toolCalls.push({ tool: "get_booking_slots", ok: result.ok, ...(result.ok ? {} : { errorCode: result.error.code }) });
    const composed = this.compose([exec], null, null, undefined, state, meta);
    // The times are not narrowed to the one asked about, so the reply says it is showing the whole day.
    const text = plan.time && result.ok ? `${TEMPLATES.WHOLE_DAY}\n\n${composed.text}` : composed.text;
    meta.latencyMs = this._clock() - started;
    return { ...composed, text, state, toolRecords: [record], executed: [exec], meta };
  }

  /** A tool is not started, or waited for, past the turn's deadline. */
  private runTool(name: string, args: Record<string, unknown>, ctx: ToolContext): Promise<ToolResult> {
    return beforeDeadline(
      () => this._tools.execute(name, args, ctx),
      () => fail("TURN_TIMEOUT", TEMPLATES.TIMED_OUT),
    );
  }

  private rememberSlots(state: RefState, data: SlotsData, name: string): void {
    state.lastSlots = { stationId: data.stationId, name, date: data.date, at: new Date(this._clock()) };
  }

  private toolContext(input: TurnInput): ToolContext {
    return {
      driver: input.driver,
      requestId: input.requestId,
      ...(input.context.selectedCarId ? { selectedCarId: input.context.selectedCarId } : {}),
      ...(input.context.location ? { location: input.context.location } : {}),
    };
  }

  /** Checks and runs one tool call. Returns what the model is told, and what happened. */
  private async handleCall(
    call: LlmToolCall,
    iteration: number,
    state: RefState,
    input: TurnInput,
    seen: Set<string>,
    executed: ExecutedTool[],
    records: ToolExecutionRecord[],
    meta: TurnMeta,
    plan: ReferencePlan | null,
    turnStartList: string,
  ): Promise<{ kind: "invalid" | "clarification" | "terminal" | "repeated" | "ran"; message: string; clarification?: Clarification }> {
    const name = String(call.name ?? "").slice(0, 64);
    const record = (r: Omit<ToolExecutionRecord, "iteration" | "tool" | "argsRaw">) => {
      records.push({ iteration, tool: name, argsRaw: call.arguments, ...r });
      meta.toolCalls.push({ tool: name, ok: r.ok, ...(r.errorCode ? { errorCode: r.errorCode } : {}) });
    };

    const tool = modelToolByName(name);
    if (!tool) {
      record({ normalizations: [], ok: false, errorCode: "UNKNOWN_TOOL", durationMs: 0 });
      return {
        kind: "invalid",
        message: `Error: there is no tool called "${name}". The tools are: ${MODEL_TOOLS.map((t) => t.name).join(", ")}. They only look things up: nothing here can book, approve, confirm or pay. Only the driver can send a booking request, with Approve on the booking card. Call one of them, or answer without a tool.`,
      };
    }

    const norm = normalizeArgs(call.arguments, tool.normalization);
    if (!norm.ok) {
      record({ normalizations: [], ok: false, errorCode: "INVALID_ARGUMENTS", durationMs: 0 });
      return { kind: "invalid", message: `Error: ${norm.message} Send the arguments as a JSON object.` };
    }
    meta.normalizations += norm.applied.length;
    const parsed = tool.schema.safeParse(norm.args);
    if (!parsed.success) {
      const issues = parsed.error.issues.map((i) => `${i.path.join(".") || "arguments"}: ${i.message}`).join("; ");
      record({ normalizations: norm.applied, ok: false, errorCode: "INVALID_ARGUMENTS", durationMs: 0 });
      const hint =
        name !== "find_compatible_stations" && name !== "get_selected_vehicle" && state.lastResults.length === 0
          ? " No station list has been shown yet: to find stations, call find_compatible_stations."
          : "";
      return { kind: "invalid", message: `Error: invalid arguments for ${name}: ${issues}.${hint} Fix them and call again, or answer without a tool.` };
    }

    // The driver referred to stations already shown: a new search would silently replace that list, and the model may
    // not point at stations the driver did not mention.
    if (plan) {
      const listUnchanged = state.lastResults.map((r) => r.stationId).join(",") === turnStartList;
      const wanted = [...plan.positions.map(String), ...(plan.selected ? ["selected"] : [])];
      if (name === "find_compatible_stations" && listUnchanged) {
        record({ normalizations: norm.applied, ok: false, errorCode: "REFERS_TO_SHOWN_LIST", durationMs: 0 });
        return {
          kind: "invalid",
          message: `Error: the driver is asking about ${wanted.join(", ")} of the list already shown. Do not search again: use get_charger_availability, get_booking_slots or compare_stations with stations ${JSON.stringify(wanted.map((w) => (w === "selected" ? w : Number(w))))}.`,
        };
      }
      const data = parsed.data as { stations?: unknown[]; station?: unknown };
      const refs = (data.stations ?? (data.station !== undefined ? [data.station] : [])).map(String);
      const invented = refs.filter((r) => !wanted.includes(r));
      if (listUnchanged && invented.length) {
        record({ normalizations: norm.applied, ok: false, errorCode: "REFERENCE_MISMATCH", durationMs: 0 });
        return {
          kind: "invalid",
          message: `Error: the driver only referred to ${wanted.join(", ")}; ${invented.join(", ")} ${invented.length === 1 ? "was" : "were"} not mentioned. Use exactly the stations the driver referred to.`,
        };
      }
    }

    // Only a charger the driver named narrows the slots: the model adds one unasked, which would hide the others.
    let modelArgs: unknown = parsed.data;
    if (name === "get_booking_slots") {
      const { charger: sent, ...rest } = parsed.data as { charger?: number };
      const named = namedCharger(input.userText);
      modelArgs = named === undefined ? rest : { ...rest, charger: named };
      if (sent !== named) norm.applied.push(named === undefined ? `charger: ${sent} removed (not asked for)` : `charger: set to ${named}, as the driver named it`);
    }

    const now = new Date(this._clock());
    const internal = tool.toInternal(modelArgs, state, now);
    if (!internal.ok) {
      record({ normalizations: norm.applied, ok: false, errorCode: `CLARIFY_${internal.clarification.code}`, durationMs: 0 });
      return { kind: "clarification", message: `Needs the driver: ${internal.clarification.message}`, clarification: internal.clarification };
    }

    const key = `${name}:${stable(internal.args)}`;
    if (seen.has(key)) {
      record({ args: internal.args, normalizations: norm.applied, ok: false, errorCode: "REPEATED_CALL", durationMs: 0 });
      return { kind: "repeated", message: "Already done this turn; the app shows that result. Answer the driver now." };
    }
    seen.add(key);

    const ctx = this.toolContext(input);
    const known = new Map<string, string>([
      ...state.lastResults.map((r) => [r.stationId, r.name] as const),
      ...(state.selectedStation ? [[state.selectedStation.stationId, state.selectedStation.name] as const] : []),
    ]);
    const ids = [internal.args.stationId, ...((internal.args.stationIds as string[] | undefined) ?? [])].filter((x): x is string => typeof x === "string");
    const stationNames = Object.fromEntries(ids.filter((id) => known.has(id)).map((id) => [id, known.get(id)!]));

    const t0 = this._clock();
    const result = await this.runTool(name, internal.args, ctx);
    const durationMs = this._clock() - t0;
    const exec: ExecutedTool = result.ok
      ? { tool: name, args: internal.args, ok: true, data: result.data, stationNames }
      : { tool: name, args: internal.args, ok: false, error: result.error, stationNames };
    const previousList = state.lastResults.map((r) => r.stationId).join(",");
    const digest = digestFor(exec);
    record({ args: internal.args, normalizations: norm.applied, ok: result.ok, ...(result.ok ? {} : { errorCode: result.error.code }), durationMs, resultDigest: digest });

    if (!result.ok && result.error.code === "SESSION_EXPIRED") throw new TurnAbort("session_expired", result.error.message);
    executed.push(exec);

    // Looking at something else ends the slots as the thing a follow-up is about.
    if (result.ok && name !== "get_booking_slots" && name !== "get_selected_vehicle") delete state.lastSlots;
    if (result.ok && name === "get_booking_slots") this.rememberSlots(state, result.data as SlotsData, stationNames[String(internal.args.stationId)] ?? "");
    // The list the driver now sees becomes what "1", "2", ... mean.
    if (result.ok && name === "find_compatible_stations") {
      const shown = shownStations(result.data as FindData);
      state.lastResults = shown.map((s) => ({ position: s.position, stationId: s.stationId, name: s.name }));
      state.lastResultsAt = now;
      // Never replace a list silently: the reply says the numbers now refer to the new list.
      if (previousList && previousList !== state.lastResults.map((r) => r.stationId).join(",")) exec.replacedEarlierList = true;
    }
    if (!result.ok && TERMINAL.has(result.error.code)) return { kind: "terminal", message: digest };
    return { kind: "ran", message: digest };
  }

  /** A conversational message: one model call with no tools offered, so no EV Spot call can happen. */
  private async conversational(input: TurnInput, meta: TurnMeta): Promise<{ outcome: TurnResult["outcome"]; text: string }> {
    const fallback = /\b(thanks?|thank you|thx|ty)\b/i.test(input.userText) ? TEMPLATES.THANKS : TEMPLATES.GREETING;
    const remaining = input.deadline - this._clock();
    if (remaining < MIN_LLM_BUDGET_MS) return { outcome: "fallback", text: fallback };
    meta.llmCalls++;
    const t0 = this._clock();
    try {
      const resp = await this._llm.chat({
        messages: [{ role: "system", content: CONVERSATIONAL_PROMPT }, ...input.history.map((m) => ({ role: m.role, content: m.text }) as LlmMessage), { role: "user", content: input.userText }],
        timeoutMs: Math.min(this._limits.llmTimeoutMs, remaining),
      });
      meta.llmMs += this._clock() - t0;
      meta.promptTokens += resp.usage.promptTokens ?? 0;
      meta.replyTokens += resp.usage.replyTokens ?? 0;
      // No tools were offered; any tool call is ignored, never run.
      if (resp.truncated || resp.toolCalls.length) {
        meta.guard = resp.truncated ? "truncated" : "tool_call_ignored";
        return { outcome: "fallback", text: fallback };
      }
      const g = guardModelSentence(resp.content, []);
      if (g.ok) return { outcome: "answered", text: g.text };
      meta.guard = g.reason;
      return { outcome: "fallback", text: fallback };
    } catch (e) {
      meta.llmMs += this._clock() - t0;
      if (!(e instanceof LlmError)) throw e;
      meta.stopReason = "llm_failed";
      return { outcome: "fallback", text: fallback };
    }
  }

  /** Tells the model which stations the driver's message refers to, by number and name (never by id). */
  private referenceHint(plan: ReferencePlan, state: RefState): string {
    const parts = plan.positions.map((p) => `${p}. ${state.lastResults.find((r) => r.position === p)?.name ?? ""}`.trim());
    if (plan.selected && state.selectedStation) parts.push(`"selected" (${state.selectedStation.name})`);
    return `The driver's message refers to: ${parts.join("; ")}. Use exactly these references (stations: ${JSON.stringify([...plan.positions, ...(plan.selected ? ["selected"] : [])])}). Do not search again.`;
  }

  private compose(
    executed: ExecutedTool[],
    finalText: string | null,
    clarification: Clarification | null,
    stop: StopReason | undefined,
    state: RefState,
    meta: TurnMeta,
  ): { outcome: TurnResult["outcome"]; text: string; cards: Card[] } {
    const cards = cardsFor(executed);
    // Last check on every part meant for the driver: nothing that exposes internal details goes out.
    const factual = [
      ...new Set(
        executed
          .map(replyFor)
          .filter(Boolean)
          .map((part) => {
            const leak = internalDetail(part);
            if (!leak) return part;
            this._logger.warn("Reply part withheld: internal detail", { leak });
            return TEMPLATES.GENERIC_ERROR;
          }),
      ),
    ];
    // Names the model's own sentence must not repeat. Some card rows have no name (a station EV Spot no longer lists), so
    // only real names are kept: nothing is made up for the others.
    const names = [
      ...state.lastResults.map((r) => r.name),
      ...(state.selectedStation ? [state.selectedStation.name] : []),
      ...cards.flatMap((c) => ("stations" in c ? c.stations.map((s) => (s as { name?: unknown }).name) : [])),
      // The car's name is a fact too: a bare "Nexon" as the model's sentence says nothing and looks broken.
      ...executed.map((e) => (e.data as { vehicle?: { nickname?: unknown } } | undefined)?.vehicle?.nickname),
    ].filter((n): n is string => typeof n === "string" && n.trim().length > 0);

    if (clarification) return { outcome: "clarification", text: [...factual, clarification.message].join("\n\n"), cards };

    if (executed.length === 0) {
      // After a refused call the model's own words would describe a lookup that never happened: use fixed wording.
      if (finalText !== null && meta.retryUsed) {
        meta.guard = "after_refused_call";
        const askedForMissingTool = meta.toolCalls.some((t) => t.errorCode === "UNKNOWN_TOOL");
        return { outcome: "fallback", text: askedForMissingTool ? TEMPLATES.CAPABILITIES : TEMPLATES.RETRY_FAILED, cards };
      }
      if (finalText !== null) {
        const g = guardModelSentence(finalText, names);
        if (g.ok) return { outcome: "answered", text: g.text, cards };
        meta.guard = g.reason;
        return { outcome: "fallback", text: TEMPLATES.CAPABILITIES, cards };
      }
      const text = stop === "retry_failed" ? TEMPLATES.RETRY_FAILED : stop === "truncated" ? TEMPLATES.CAPABILITIES : TEMPLATES.NOTHING_FOUND_IN_LIMIT;
      return { outcome: "fallback", text, cards };
    }

    let lead: string | null = null;
    if (finalText !== null) {
      const g = guardModelSentence(finalText, names);
      if (g.ok) lead = g.text;
      else meta.guard = g.reason;
    }
    const limited = stop === "iteration_limit" || stop === "tool_limit" || stop === "time_limit";
    // Cut off by the turn's deadline: the timed-out lookup says so itself, after whatever was found in time.
    const timedOut = executed.some((e) => !e.ok && e.error?.code === "TURN_TIMEOUT");
    const prefix = timedOut ? null : limited ? TEMPLATES.LIMIT_REACHED : stop === "llm_failed" ? TEMPLATES.WORDING_UNAVAILABLE : lead;
    const suffix = stop === "retry_failed" ? TEMPLATES.RETRY_FAILED : null;
    const fallback = timedOut || limited || stop === "llm_failed" || stop === "retry_failed" || stop === "truncated";
    if (fallback) this._logger.info("Agent turn used fixed wording", { stopReason: stop });
    return { outcome: fallback ? "fallback" : "answered", text: [prefix, ...factual, suffix].filter(Boolean).join("\n\n"), cards };
  }
}
