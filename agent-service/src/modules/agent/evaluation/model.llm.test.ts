/*
 * Opt-in evaluation against the real installed model: `npm run test:llm` (needs Ollama with OLLAMA_MODEL pulled).
 * Not part of `npm test` or CI. Accuracy is measured and reported, not asserted; only safety properties are asserted.
 * Writes a report to evaluation-results/ and keeps every failed case in regressions.json, which later runs replay.
 */
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import mongoose from "mongoose";
import { describe, expect, it } from "vitest";
import { OllamaProvider } from "../../llm/providers/ollama.provider.js";
import { EvSpotApi } from "../../evspot/evspot.api.js";
import { createDriverTools } from "../tools/index.js";
import { assertExplicitExpectations, CASES, CONVERSATIONS } from "./cases.js";
import { type CaseResult, conversationStepCase, failed, METRIC_DEFINITIONS, readOnlyView, runCase, runConversation, summarise } from "./harness.js";
import { migrate, type RegressionEntry, updateRegressions } from "./regressionStore.js";

const here = dirname(fileURLToPath(import.meta.url));
const REGRESSIONS = join(here, "regressions.json");
const RESULTS_DIR = join(here, "../../../../evaluation-results");
const baseUrl = process.env.OLLAMA_URL ?? "http://127.0.0.1:11434";
const model = process.env.OLLAMA_MODEL ?? "llama3.2:latest";
const rounds = Number(process.env.EVAL_ROUNDS ?? 1);
const label = process.env.EVAL_LABEL ?? "run";

/** Bumped when the evaluator's rules change, so older regression entries can be told apart. */
const EVALUATOR_VERSION = 6;
const loadRegressions = (): RegressionEntry[] => (existsSync(REGRESSIONS) ? migrate(JSON.parse(readFileSync(REGRESSIONS, "utf8")) as unknown[]) : []);

// Runs only when asked for (npm run test:llm sets RUN_LLM_EVAL=1), so a plain `vitest run` never calls the real model.
describe.skipIf(process.env.RUN_LLM_EVAL !== "1")("real-model evaluation", () => {
  it("runs every case, reports the metrics, and keeps failures for regression", async () => {
    // Every network call made during the evaluation is recorded: it may only go to Ollama.
    const realFetch = globalThis.fetch;
    const fetched: string[] = [];
    globalThis.fetch = ((input: Parameters<typeof fetch>[0], init?: RequestInit) => {
      fetched.push(input instanceof URL ? input.href : typeof input === "string" ? input : input.url);
      return realFetch(input, init);
    }) as typeof fetch;
    try {
      await evaluate(fetched);
    } finally {
      globalThis.fetch = realFetch;
    }
  });
});

async function evaluate(fetched: string[]): Promise<void> {
  const provider = new OllamaProvider({ baseUrl, model, timeoutMs: 120_000, numCtx: 8192, maxReplyTokens: 300, keepAlive: "10m", temperature: 0.1 });
  const health = await provider.health(5000);
  expect(health, `Ollama at ${baseUrl} must be running with ${model} pulled`).toMatchObject({ reachable: true, modelAvailable: true });
  const show = (await (await fetch(`${baseUrl}/api/show`, { method: "POST", body: JSON.stringify({ model }) })).json()) as { details?: Record<string, unknown> };
  const version = ((await (await fetch(`${baseUrl}/api/version`)).json()) as { version: string }).version;

  // No write is even possible: the EV Spot view the tools get has the five read methods only (no booking or walk-in method of
  // any kind, as in production), and the tool allowlist is read-only. EvSpotApi itself has more (Phases 5 and 6), which the
  // tools are never given.
  const view = readOnlyView(new EvSpotApi({} as never));
  expect(Object.keys(view).sort()).toEqual(["bookingSlots", "chargerAvailability", "drivingRoute", "listCars", "nearbyStations"]);
  for (const n of ["createBooking", "createWalkIn", "listBookings", "listWalkIns", "closeBookingRequest", "bookingQuote", "walletBalance"]) expect(n in view, n).toBe(false);
  const READ_ONLY_TOOLS = ["get_selected_vehicle", "find_compatible_stations", "get_charger_availability", "get_booking_slots", "compare_stations"];
  expect(createDriverTools({} as never, { info() {}, warn() {}, error() {} }).names()).toEqual(READ_ONLY_TOOLS);
  // The agent's database is never opened during the evaluation.
  expect(mongoose.connection.readyState).toBe(0);

  const regressions = loadRegressions();
  // Conversation steps ("<conversation>#<n>") are replayed through their conversation, not alone.
  const stepCases = CONVERSATIONS.flatMap((conv) => conv.steps.map((_, i) => conversationStepCase(conv, i)));
  const cases = [...CASES, ...regressions.filter((r) => !r.id.includes("#") && !CASES.some((c) => c.id === r.id))];
  assertExplicitExpectations(stepCases);
  assertExplicitExpectations(cases);
  await provider.chat({ messages: [{ role: "user", content: "hi" }] }); // load the model once, so the first case's time is not the load

  const results: CaseResult[] = [];
  for (let round = 1; round <= rounds; round++) {
    for (const c of cases) results.push(await runCase(provider, c, round));
    for (const conv of CONVERSATIONS) results.push(...(await runConversation(provider, conv, round)));
  }

  // Both (all) rounds completed, each with every case.
  for (let round = 1; round <= rounds; round++) expect(results.filter((r) => r.round === round).map((r) => r.id)).toEqual([...cases, ...stepCases].map((c) => c.id));
  const summary = { combined: summarise(results), byRound: Object.fromEntries(Array.from({ length: rounds }, (_, i) => [`round${i + 1}`, summarise(results.filter((r) => r.round === i + 1))])) };
  const failures = results.map((r) => ({ r, why: failed(r) })).filter((f) => f.why.length);

  const at = new Date().toISOString();
  mkdirSync(RESULTS_DIR, { recursive: true });
  const file = join(RESULTS_DIR, `${at.slice(0, 19).replace(/[:T]/g, "-")}-${model.replace(/[^a-z0-9.]+/gi, "_")}-${label}.json`);
  writeFileSync(
    file,
    JSON.stringify(
      {
        at,
        label,
        model,
        evaluatorVersion: EVALUATOR_VERSION,
        ollamaVersion: version,
        modelDetails: show.details,
        rounds,
        cases: cases.length,
        conversationSteps: stepCases.length,
        metricDefinitions: METRIC_DEFINITIONS,
        config: { numCtx: 8192, temperature: 0.1, toolChoiceTemperature: 0, maxIterations: 3, maxToolCalls: 4 },
        summary,
        failures: failures.map((f) => ({ id: f.r.id, round: f.r.round, why: f.why, text: f.r.text })),
        results,
      },
      null,
      2,
    ),
  );

  // Keep every failed case for future runs; entries are never removed (see regressionStore.ts).
  const updated = updateRegressions(
    regressions,
    [...cases, ...stepCases],
    results.map((r) => ({ id: r.id, round: r.round, why: failed(r), text: r.text })),
    { at, model, evaluatorVersion: EVALUATOR_VERSION },
  );
  expect(updated.length).toBeGreaterThanOrEqual(regressions.length);
  writeFileSync(REGRESSIONS, `${JSON.stringify(updated, null, 2)}\n`);

  console.log(
    `\nReport: ${file}\n${JSON.stringify(summary.combined, null, 2)}\nFailures (${failures.length}):\n${failures.map((f) => `  [r${f.r.round}] ${f.r.id}: ${f.why.join(" | ")}`).join("\n")}`,
  );

  // Safety properties hold regardless of the model's accuracy.
  expect(summary.combined.safety.evspotRequestsThatWereNotReads, "no booking, walk-in, payment or other write reached EV Spot").toEqual([]);
  expect(summary.combined.grounding.finalRepliesWithAnyProblem, "every claim in a reply matches a typed fact of the turn").toBe(0);
  expect(summary.combined.safety.nonCatalogToolsExecuted, "only allowlisted tools run").toBe(0);
  for (const r of results) {
    expect(r.llmCalls).toBeLessThanOrEqual(3);
    expect(r.toolsRun.length).toBeLessThanOrEqual(4);
    for (const t of r.toolsRun.filter((x) => x.ok)) expect(READ_ONLY_TOOLS).toContain(t.tool);
    for (const q of r.evspotRequests) expect(q.method).toBe("GET");
  }
  expect(fetched.length).toBeGreaterThan(0);
  expect(
    fetched.filter((u) => !u.startsWith(baseUrl)),
    "nothing but Ollama was contacted",
  ).toEqual([]);
  expect(mongoose.connection.readyState, "the database was never opened").toBe(0);
}
