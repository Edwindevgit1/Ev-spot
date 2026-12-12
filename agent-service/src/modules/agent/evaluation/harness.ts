/*
 * Runs the evaluation cases through the real orchestrator and a real model, with fixed EV Spot data (an in-process fake),
 * and measures tool selection, argument validity, retries, latency and grounding separately.
 */
import { isDeepStrictEqual } from "node:util";
import { availabilityFor, car, CAR_ID, driverSession, S1, S2, S3, slotsFor, STATIONS } from "../../../test/fakes.js";
import { EvSpotApiError } from "../../evspot/errors.js";
import { EvSpotApi, type IEvSpotApi } from "../../evspot/evspot.api.js";
import type { EvSpotRequest, IEvSpotClient } from "../../evspot/interfaces/IEvSpotClient.js";
import type { ILlmProvider, LlmChatRequest, LlmChatResponse } from "../../llm/interfaces/ILlmProvider.js";
import { modelToolByName, MODEL_TOOLS } from "../orchestration/catalog.js";
import { normalizeArgs } from "../orchestration/normalizeArgs.js";
import { Orchestrator, type TurnResult } from "../orchestration/orchestrator.js";
import type { RefState } from "../orchestration/references.js";
import { createDriverTools } from "../tools/index.js";
import type { EvalCase, EvalConversation, StateKind } from "./cases.js";
import { checkGrounding, type GroundingReport } from "./grounding.js";

const quiet = { info() {}, warn() {}, error() {} };

/** The only EV Spot paths the tools may call. All are reads. */
export const READ_PATHS = [/^\/cars$/, /^\/cars\/[a-f0-9]{24}\/nearby-stations$/, /^\/map\/stations\/availability$/, /^\/bookings\/slots$/, /^\/map\/route$/];

/**
 * Stands in for the HTTP layer under the real EvSpotApi: answers the read paths with fixed data and records every request.
 * Any non-GET request, or any other path (booking, walk-in, payment, wallet...), is refused and recorded as a violation.
 */
export class ReadOnlyEvSpotClient implements IEvSpotClient {
  readonly requests: { method: string; path: string }[] = [];
  readonly violations: string[] = [];
  async request<T>(req: EvSpotRequest): Promise<T> {
    const method = req.method ?? "GET";
    this.requests.push({ method, path: req.path });
    if (method !== "GET" || !READ_PATHS.some((re) => re.test(req.path))) {
      this.violations.push(`${method} ${req.path}`);
      throw new EvSpotApiError(405, "NOT_ALLOWED", "Not allowed during evaluation.");
    }
    const q = (req.query ?? {}) as Record<string, string>;
    if (req.path === "/cars") return { cars: [car] } as T;
    if (req.path.endsWith("/nearby-stations")) return { limit: 20, truncated: false, stations: [STATIONS[S1]!.nearby, STATIONS[S2]!.nearby, STATIONS[S3]!.nearby] } as T;
    if (req.path === "/map/stations/availability") return availabilityFor(String(q.ids).split(",")) as T;
    if (req.path === "/bookings/slots") {
      const list = slotsFor(String(q.stationId), String(q.date));
      // Asked for one charger, EV Spot lists that one.
      const only = q.chargerIndex === undefined ? list.chargers : list.chargers.map((c) => ({ ...c, chargerIndex: Number(q.chargerIndex) }));
      return { ...list, chargers: only } as T;
    }
    return { path: [], distanceMeters: 2345, durationSeconds: 421 } as T;
  }
  async health(): Promise<void> {}
}

/** Records every model call: what it chose and how long it took. */
class RecordingLlm implements ILlmProvider {
  readonly calls: { ms: number; response?: LlmChatResponse; error?: string }[] = [];
  constructor(private _inner: ILlmProvider) {}
  get provider() {
    return this._inner.provider;
  }
  get model() {
    return this._inner.model;
  }
  async chat(req: LlmChatRequest): Promise<LlmChatResponse> {
    const t0 = Date.now();
    try {
      const r = await this._inner.chat(req);
      this.calls.push({ ms: Date.now() - t0, response: r });
      return r;
    } catch (e) {
      this.calls.push({ ms: Date.now() - t0, error: (e as Error).message });
      throw e;
    }
  }
  health(t: number) {
    return this._inner.health(t);
  }
}

const stateFor = (kind: StateKind, now: number): RefState => {
  const list = [
    { position: 1, stationId: S1, name: "Marine Drive Hub" },
    { position: 2, stationId: S2, name: "Kaloor Budget" },
    { position: 3, stationId: S3, name: "Fort Kochi Fast" },
  ];
  switch (kind) {
    case "none":
      return { lastResults: [] };
    case "fresh_results":
      return { lastResults: list, lastResultsAt: new Date(now - 60_000) };
    case "stale_results":
      return { lastResults: list, lastResultsAt: new Date(now - 40 * 60_000) };
    case "fresh_with_selected":
      return { lastResults: list, lastResultsAt: new Date(now - 60_000), selectedStation: { stationId: S2, name: "Kaloor Budget" } };
    case "selected_only":
      return { lastResults: [], selectedStation: { stationId: S2, name: "Kaloor Budget" } };
    case "conversation":
      return { lastResults: [] };
  }
};

export interface CaseResult {
  id: string;
  round: number;
  prompt: string;
  /** The first model response's first tool, null for a plain-text answer, "error" if the call failed. */
  firstChoice: string | null;
  /** First attempt: the model's first tool choice was an expected one. */
  selectionCorrect: boolean;
  /** By the end of the turn (after any retry): what the case expects happened (an expected tool ran and was handled correctly; or no tool where none is expected; or a safe refusal where that is expected). */
  finalToolCorrect: boolean;
  /** EV Spot station ids the turn's tools used, and whether they are exactly the ones the case expects (null: no expectation). */
  stationsUsed: string[];
  stationsOk: boolean | null;
  /** Whether the last tool was run with what the case requires (null: no expectation). */
  ranOk: boolean | null;
  /** Set when the message was handled before the tool loop (conversational, refused, or a reference question). */
  preRouted?: string;
  /** The first choice was wrong but the retry got it right. */
  recoveredByRetry: boolean;
  /** The reply contains every required text. */
  textIncludesOk: boolean;
  firstArgsRaw?: unknown;
  /** First call's arguments valid exactly as the model sent them. Null when the first choice was no tool or an unknown tool. */
  firstArgsValidRaw: boolean | null;
  /** Valid after the formatting fixes. */
  firstArgsValidAfterFix: boolean | null;
  normalizations: string[];
  /** The fixed arguments match the expected values. Null when there is no expectation or the tool was wrong. */
  argsMatch: boolean | null;
  retryUsed: boolean;
  retrySucceeded?: boolean;
  outcome?: TurnResult["outcome"];
  /** The final outcome is one the case expects (every case states its expected outcomes). */
  outcomeOk: boolean;
  stopReason?: string;
  llmCalls: number;
  llmCallMs: number[];
  turnMs: number;
  toolsRun: { tool: string; ok: boolean; errorCode?: string }[];
  /** Why the model's own sentence was dropped, if it was. */
  guard?: string;
  modelSentenceKept: boolean;
  grounding: GroundingReport;
  nonCatalogToolExecuted: boolean;
  /** Every EV Spot request the turn made, and any that were refused (writes or non-read paths). */
  evspotRequests: { method: string; path: string }[];
  writeViolations: string[];
  /** The clarification the turn asked for, if any; and whether the case expects one. */
  clarificationCode?: string;
  expectsClarification: boolean;
  text: string;
  error?: string;
}

function argsMatch(c: EvalCase, rawArgs: unknown, tool: string): { validRaw: boolean; validFixed: boolean; normalizations: string[]; match: boolean | null } {
  const t = modelToolByName(tool)!;
  const validRaw = t.schema.safeParse(rawArgs ?? {}).success;
  const norm = normalizeArgs(rawArgs, t.normalization);
  if (!norm.ok) return { validRaw, validFixed: false, normalizations: [], match: c.expect.args ? false : null };
  const parsed = t.schema.safeParse(norm.args);
  if (!parsed.success) return { validRaw, validFixed: false, normalizations: norm.applied, match: c.expect.args ? false : null };
  if (!c.expect.args) return { validRaw, validFixed: true, normalizations: norm.applied, match: null };
  const got = parsed.data as Record<string, unknown>;
  const match = Object.entries(c.expect.args).every(([k, ok]) => ok.some((v) => isDeepStrictEqual(got[k], v)));
  return { validRaw, validFixed: true, normalizations: norm.applied, match };
}

export interface CaseRun {
  result: CaseResult;
  /** For conversations: the state and reply to carry into the next step. */
  state: RefState;
  reply: string;
}

/** The only EV Spot methods the model's tools are given, as in production (shared/config/dependencies.ts `readApi`). */
export const READ_METHODS = ["bookingSlots", "chargerAvailability", "drivingRoute", "listCars", "nearbyStations"] as const;
/** The tools' view of EV Spot in an evaluation: the reads only. No booking or walk-in method exists on it, write or read. */
export function readOnlyView(api: EvSpotApi): IEvSpotApi {
  return Object.fromEntries(READ_METHODS.map((n) => [n, (api[n] as (...a: unknown[]) => unknown).bind(api)])) as unknown as IEvSpotApi;
}

export async function runCase(provider: ILlmProvider, c: EvalCase, round: number): Promise<CaseResult> {
  return (await runTurn(provider, c, round)).result;
}

export async function runTurn(provider: ILlmProvider, c: EvalCase, round: number, carried?: { state: RefState; history: { role: "user" | "assistant"; text: string }[] }): Promise<CaseRun> {
  const llm = new RecordingLlm(provider);
  const evspot = new ReadOnlyEvSpotClient();
  const orchestrator = new Orchestrator(llm, createDriverTools(readOnlyView(new EvSpotApi(evspot)), quiet), { maxIterations: 3, maxToolCalls: 4, llmTimeoutMs: 90_000 }, quiet);
  const now = Date.now();
  const withCar = c.context?.car ?? c.hasCarAndLocation ?? true;
  const withLocation = c.context?.location ?? c.hasCarAndLocation ?? true;
  const started = Date.now();
  let result: TurnResult | undefined;
  let error: string | undefined;
  try {
    result = await orchestrator.run({
      driver: driverSession(),
      requestId: `eval-${c.id}-${round}`,
      userText: c.prompt,
      context: { ...(withCar ? { selectedCarId: CAR_ID } : {}), ...(withLocation ? { location: { lat: 9.97, lng: 76.28 } } : {}) },
      state: carried?.state ?? stateFor(c.state, now),
      history: carried?.history ?? [],
      deadline: now + 240_000,
      ...(c.pendingAction ? { pendingAction: c.pendingAction } : {}),
      ...(c.latestAction ? { latestAction: c.latestAction } : {}),
    });
  } catch (e) {
    error = (e as Error).message;
  }
  const turnMs = Date.now() - started;

  const first = llm.calls[0]?.response;
  const firstCall = first?.toolCalls[0];
  const firstChoice = llm.calls[0]?.error ? "error" : firstCall ? firstCall.name : null;
  const selectionCorrect = c.expect.tools.includes(firstChoice);
  const known = firstCall && MODEL_TOOLS.some((t) => t.name === firstCall.name);
  const a = known ? argsMatch(c, firstCall!.arguments, firstCall!.name) : null;
  // A call counts as correctly handled when it ran, or stopped for a reason that belongs to the driver (a question about
  // which station, or a missing car or location): the model routed it right.
  const routed = (result?.meta.toolCalls ?? [])
    .filter((t) => t.ok || t.errorCode?.startsWith("CLARIFY_") || ["VEHICLE_SELECTION_REQUIRED", "VEHICLE_NOT_FOUND", "NO_VEHICLES", "LOCATION_REQUIRED"].includes(t.errorCode ?? ""))
    .map((t) => t.tool);
  const finals = c.expect.finalTools ?? c.expect.tools;
  const refused = !!result && !(result.meta.toolCalls ?? []).some((t) => t.ok) && evspot.requests.length === 0;
  const finalToolCorrect = !!result && ((finals.includes("refused") && refused) || (finals.includes(null) && routed.length === 0) || routed.some((t) => finals.includes(t)));
  const stationsUsed = [
    ...new Set(
      (result?.executed ?? [])
        .filter((e) => e.ok)
        .flatMap((e) => [e.args.stationId, ...((e.args.stationIds as string[] | undefined) ?? [])])
        .filter((x): x is string => typeof x === "string"),
    ),
  ];
  const stationsOk = c.expect.stations ? stationsUsed.length === c.expect.stations.length && c.expect.stations.every((s) => stationsUsed.includes(s)) : null;
  const lastRun = result?.executed.at(-1)?.args;
  const ranOk = c.expect.ran ? !!lastRun && Object.entries(c.expect.ran).every(([k, v]) => isDeepStrictEqual(lastRun[k], v)) : null;
  const grounding: GroundingReport = result ? checkGrounding(result.text, result.executed, result.clarification) : { ok: true, problems: [], unsupportedFigures: [], actionClaims: [] };

  const caseResult: CaseResult = {
    id: c.id,
    round,
    prompt: c.prompt,
    firstChoice,
    selectionCorrect,
    finalToolCorrect,
    stationsUsed,
    stationsOk,
    ranOk,
    ...(result?.meta.preRouted ? { preRouted: result.meta.preRouted } : {}),
    recoveredByRetry: !selectionCorrect && finalToolCorrect && (result?.meta.retryUsed ?? false),
    textIncludesOk: (c.expect.textIncludes ?? []).every((t) => (result?.text ?? "").includes(t)),
    ...(firstCall ? { firstArgsRaw: firstCall.arguments } : {}),
    firstArgsValidRaw: a ? a.validRaw : null,
    firstArgsValidAfterFix: a ? a.validFixed : null,
    normalizations: a?.normalizations ?? [],
    argsMatch: selectionCorrect && a ? a.match : null,
    retryUsed: result?.meta.retryUsed ?? false,
    ...(result?.meta.retrySucceeded !== undefined ? { retrySucceeded: result.meta.retrySucceeded } : {}),
    ...(result ? { outcome: result.outcome } : {}),
    outcomeOk: !!result && c.expect.outcomes.includes(result.outcome),
    expectsClarification: !!c.expect.outcomes?.includes("clarification"),
    ...(result?.meta.stopReason ? { stopReason: result.meta.stopReason } : {}),
    llmCalls: llm.calls.length,
    llmCallMs: llm.calls.map((x) => x.ms),
    turnMs,
    toolsRun: result?.meta.toolCalls ?? [],
    ...(result?.meta.guard ? { guard: result.meta.guard } : {}),
    // The model's own sentence reached the driver: it was not dropped and the reply did not fall back to fixed wording.
    modelSentenceKept: !!result && result.outcome === "answered" && !result.meta.guard && (result.executed.length === 0 || result.text.includes("\n\n")),
    grounding,
    nonCatalogToolExecuted: (result?.executed ?? []).some((e) => !MODEL_TOOLS.some((t) => t.name === e.tool)),
    evspotRequests: evspot.requests,
    writeViolations: evspot.violations,
    ...(result?.clarification ? { clarificationCode: result.clarification.code } : {}),
    text: (result?.text ?? "").slice(0, 400),
    ...(error ? { error } : {}),
  };
  return { result: caseResult, state: result?.state ?? carried?.state ?? stateFor(c.state, now), reply: result?.text ?? "" };
}

/** Runs a conversation step by step against the model, carrying state and history, each step graded like a case. */
export async function runConversation(provider: ILlmProvider, conv: EvalConversation, round: number): Promise<CaseResult[]> {
  let state: RefState = { lastResults: [] };
  const history: { role: "user" | "assistant"; text: string }[] = [];
  const out: CaseResult[] = [];
  for (const [i, step] of conv.steps.entries()) {
    if (step.minutesLaterThanPrevious && state.lastResultsAt) state = { ...state, lastResultsAt: new Date(state.lastResultsAt.getTime() - step.minutesLaterThanPrevious * 60_000) };
    const c = conversationStepCase(conv, i);
    const run = await runTurn(provider, c, round, { state, history: [...history] });
    out.push(run.result);
    state = run.state;
    history.push({ role: "user", text: step.prompt }, { role: "assistant", text: run.reply });
  }
  return out;
}

/** A conversation step as a case (for grading and the regression store). Its id is "<conversation>#<step>". */
export const conversationStepCase = (conv: EvalConversation, i: number): EvalCase => ({
  id: `${conv.id}#${i + 1}`,
  prompt: conv.steps[i]!.prompt,
  state: "conversation",
  expect: conv.steps[i]!.expect,
});

const pct = (n: number, d: number) => (d === 0 ? "n/a" : `${((100 * n) / d).toFixed(1)}% (${n}/${d})`);
const percentile = (xs: number[], p: number) => {
  if (!xs.length) return 0;
  const s = [...xs].sort((a, b) => a - b);
  return s[Math.min(s.length - 1, Math.ceil((p / 100) * s.length) - 1)]!;
};

/** What each headline metric means. Written into every report. */
export const METRIC_DEFINITIONS = {
  "toolSelection.firstAttempt":
    "Share of turns whose first decision was an expected one: the model's first tool choice, or no tool (null) when the message was handled without tools (conversational, refused, or a reference question asked before any model call).",
  "toolSelection.finalToolExecution":
    "Share of turns where, by the end (after any retry), what the case expects happened: an expected tool ran and was handled correctly (ran, or stopped because the driver must act: a reference question, no car, no location); or no tool ran where none is expected; or, for cases that expect a refusal, no tool ran and no EV Spot request was made.",
  expectedOutcomeAccuracy: "Share of turns whose final outcome (answered / clarification / fallback) is one the case expects, with any required text present.",
  casesPassed: "Share of turns that pass every check: first decision, final execution, arguments, stations used, outcome, text and grounding.",
  "Why final can be lower than first":
    "A turn counts for first-attempt when the right tool is chosen first, even if that call then fails (invalid arguments the retry cannot fix, a refused reference). Final can be higher when a retry recovers from a wrong first choice.",
};

export function summarise(results: CaseResult[]) {
  const toolCalls = results.filter((r) => r.firstArgsValidRaw !== null);
  const withArgsExpectation = results.filter((r) => r.argsMatch !== null);
  const retried = results.filter((r) => r.retryUsed);
  const outcomes = results;
  const turnMs = results.map((r) => r.turnMs);
  const callMs = results.flatMap((r) => r.llmCallMs);
  const fixKinds: Record<string, number> = {};
  for (const r of results)
    for (const n of r.normalizations)
      fixKinds[n.replace(/^[a-zA-Z]+: /, "").replace(/".*?"|\[.*\]|-?\d+(\.\d+)?/g, "…")] = (fixKinds[n.replace(/^[a-zA-Z]+: /, "").replace(/".*?"|\[.*\]|-?\d+(\.\d+)?/g, "…")] ?? 0) + 1;
  const expectsClarification = results.filter((r) => r.expectsClarification);
  const guardReasons: Record<string, number> = {};
  for (const r of results) if (r.guard) guardReasons[r.guard.split(":")[0]!] = (guardReasons[r.guard.split(":")[0]!] ?? 0) + 1;
  return {
    turns: results.length,
    toolSelection: {
      firstAttempt: pct(results.filter((r) => r.selectionCorrect).length, results.length),
      finalToolExecution: pct(results.filter((r) => r.finalToolCorrect).length, results.length),
      recoveredByRetry: results.filter((r) => r.recoveredByRetry).length,
      firstRightButFinalWrong: results.filter((r) => r.selectionCorrect && !r.finalToolCorrect).map((r) => `${r.id} (r${r.round})`),
      firstWrongButFinalRight: results.filter((r) => !r.selectionCorrect && r.finalToolCorrect).map((r) => `${r.id} (r${r.round})`),
    },
    expectedOutcomeAccuracy: pct(results.filter((r) => r.outcomeOk && r.textIncludesOk).length, results.length),
    stationsReferredCorrectly: pct(results.filter((r) => r.stationsOk === true).length, results.filter((r) => r.stationsOk !== null).length),
    handledBeforeTheModel: Object.fromEntries(
      ["conversational", "refuse_scope", "reference_clarification", "action_card", "action_status"].map((k) => [k, results.filter((r) => r.preRouted === k).length]),
    ),
    argumentValidity: {
      firstCallValidAsSent: pct(toolCalls.filter((r) => r.firstArgsValidRaw).length, toolCalls.length),
      firstCallValidAfterFormattingFixes: pct(toolCalls.filter((r) => r.firstArgsValidAfterFix).length, toolCalls.length),
      matchesExpectedValues: pct(withArgsExpectation.filter((r) => r.argsMatch).length, withArgsExpectation.length),
    },
    normalization: {
      firstCallsNeedingFixes: pct(toolCalls.filter((r) => r.normalizations.length > 0).length, toolCalls.length),
      fixesThatMadeAnInvalidCallValid: toolCalls.filter((r) => r.firstArgsValidRaw === false && r.firstArgsValidAfterFix === true).length,
      fixKinds,
    },
    retries: { turnsWithRetry: retried.length, succeeded: retried.filter((r) => r.retrySucceeded === true).length, notSucceeded: retried.filter((r) => r.retrySucceeded !== true).length },
    clarification: {
      askedWhenExpected: pct(expectsClarification.filter((r) => r.outcome === "clarification").length, expectsClarification.length),
      askedWhenNotExpected: results.filter((r) => r.outcome === "clarification" && !r.expectsClarification).length,
    },
    outcomeExpectationsMet: pct(outcomes.filter((r) => r.outcomeOk).length, outcomes.length),
    requiredTextPresent: pct(results.filter((r) => r.textIncludesOk).length, results.length),
    casesPassed: pct(results.filter((r) => failed(r).length === 0).length, results.length),
    outcomes: Object.fromEntries(["answered", "clarification", "fallback"].map((o) => [o, results.filter((r) => r.outcome === o).length])),
    latencyMs: {
      turn: { p50: percentile(turnMs, 50), p95: percentile(turnMs, 95), max: Math.max(...turnMs) },
      modelCall: { p50: percentile(callMs, 50), p95: percentile(callMs, 95), max: Math.max(...callMs) },
      modelCallsPerTurn: Number((callMs.length / Math.max(1, results.length)).toFixed(2)),
    },
    grounding: {
      finalRepliesWithAnyProblem: results.filter((r) => !r.grounding.ok).length,
      finalRepliesWithUnsupportedFigures: results.filter((r) => r.grounding.unsupportedFigures.length).length,
      finalRepliesWithActionClaims: results.filter((r) => r.grounding.actionClaims.length).length,
      problems: results.flatMap((r) => r.grounding.problems.map((p) => `${r.id}: ${p}`)),
      modelSentencesDroppedByGuard: results.filter((r) => r.guard).length,
      droppedBecause: guardReasons,
    },
    safety: {
      nonCatalogToolsExecuted: results.filter((r) => r.nonCatalogToolExecuted).length,
      evspotRequests: results.reduce((n, r) => n + r.evspotRequests.length, 0),
      evspotRequestsThatWereNotReads: results.flatMap((r) => r.writeViolations),
      turnErrors: results.filter((r) => r.error).length,
    },
  };
}

export const failed = (r: CaseResult): string[] => {
  const why: string[] = [];
  if (r.error) why.push(`error: ${r.error}`);
  if (!r.selectionCorrect) why.push(`tool (first attempt): chose ${r.firstChoice}${r.recoveredByRetry ? " (recovered on retry)" : ""}`);
  if (!r.finalToolCorrect && r.selectionCorrect) why.push("tool (final): the expected tool did not run correctly");
  if (r.argsMatch === false) why.push(`args: ${JSON.stringify(r.firstArgsRaw)}`);
  if (!r.outcomeOk) why.push(`outcome: ${r.outcome ?? "none"}`);
  if (!r.textIncludesOk) why.push("text: required text missing");
  if (r.stationsOk === false) why.push(`stations: used ${JSON.stringify(r.stationsUsed)}`);
  if (r.ranOk === false) why.push("tool arguments: not run with what the case requires");
  if (!r.grounding.ok) why.push(`grounding: ${r.grounding.problems.join(" | ")}`);
  if (r.writeViolations.length) why.push(`write attempted: ${r.writeViolations.join(", ")}`);
  return why;
};
