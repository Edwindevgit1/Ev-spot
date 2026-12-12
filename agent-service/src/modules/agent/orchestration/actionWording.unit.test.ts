/*
 * Phase 6e, deterministic coverage (no real model): what the assistant says about booking and walk-in requests, kind by kind
 * and status by status, and that nothing typed in chat can approve, reject, cancel or otherwise change one. The real-model
 * evaluation is separate (evaluation/model.llm.test.ts, Ollama only) and is not part of these tests.
 */
import { describe, expect, it, vi } from "vitest";
import { call, calls, CAR_ID, driverSession, fakeEvSpotApi, llmDown, S1, S2, S3, says, ScriptedLlm } from "../../../test/fakes.js";
import { checkGrounding } from "../evaluation/grounding.js";
import { createDriverTools } from "../tools/index.js";
import { type ActionKindName, type ActionStatusName, type ActionSummary, allActionWording, isActionStatusQuestion, statusText, typedReplyText, WALK_IN_TEMPLATES } from "./actionWording.js";
import { guardModelSentence } from "./groundingGuard.js";
import { isBookReply, isDecisionReply, isWalkInCancelQuestion } from "./intent.js";
import { Orchestrator, type TurnInput } from "./orchestrator.js";
import { SYSTEM_PROMPT } from "./prompt.js";
import type { RefState } from "./references.js";
import { TEMPLATES } from "./replies.js";

const logger = { info: vi.fn(), warn: vi.fn(), error: vi.fn() };
const LIMITS = { maxIterations: 3, maxToolCalls: 4, llmTimeoutMs: 30_000 };
const KINDS: ActionKindName[] = ["booking", "walk_in"];
const STATUSES: ActionStatusName[] = ["proposed", "approving", "succeeded", "outcome_unknown", "stale", "failed_before_create", "rejected", "expired", "cancelled", "superseded"];
const HASH = "9f2c".repeat(16);
const fresh = (): RefState => ({
  lastResults: [
    { position: 1, stationId: S1, name: "Marine Drive Hub" },
    { position: 2, stationId: S2, name: "Kaloor Budget" },
    { position: 3, stationId: S3, name: "Fort Kochi Fast" },
  ],
  lastResultsAt: new Date(Date.now() - 60_000),
  selectedStation: { stationId: S2, name: "Kaloor Budget" },
});
const input = (over: Partial<TurnInput> = {}): TurnInput => ({
  driver: driverSession(),
  requestId: "rid-1",
  userText: "hi",
  context: { selectedCarId: CAR_ID, location: { lat: 9.97, lng: 76.28 } },
  state: fresh(),
  history: [],
  deadline: Date.now() + 60_000,
  ...over,
});
/** A model, tool registry and EV Spot that record everything: nothing may be used by an intercepted message. */
function watched(steps: ConstructorParameters<typeof ScriptedLlm>[0] = [says("Your walk-in is accepted and charging has started!")]) {
  const fake = fakeEvSpotApi();
  const llm = new ScriptedLlm(steps);
  const tools = createDriverTools(fake.api, logger);
  const execute = vi.spyOn(tools, "execute");
  return { llm, execute, mocks: fake.mocks, orchestrator: new Orchestrator(llm, tools, LIMITS, logger) };
}
const untouched = (mocks: ReturnType<typeof fakeEvSpotApi>["mocks"]) => Object.values(mocks).every((m) => m.mock.calls.length === 0);

/** Everything a driver might type that is an answer, not a question. Each must be left to the action's own card. */
const TYPED = [
  "yes",
  "Yes, go ahead",
  "no",
  "confirm",
  "approve",
  "reject",
  "cancel",
  "go ahead",
  "haan",
  "nahi",
  "ok",
  "👍",
  "👎",
  "✅",
  "❌",
  `approve ${HASH}`,
  HASH,
  `${HASH} yes`,
  "yes please book it now",
  "cancel it",
  "decline",
];

describe.each(KINDS)("typed answers while a %s request is open: fixed wording for its kind, and nothing changes", (kind) => {
  const card = kind === "walk_in" ? "walk-in card" : "booking card";
  const other = kind === "walk_in" ? /\bbooking\b/i : /walk[- ]?in/i;

  it.each(TYPED)("proposed: %j", async (text) => {
    expect(isDecisionReply(text)).toBe(true);
    const { llm, execute, mocks, orchestrator } = watched();
    const state = fresh();
    const before = structuredClone(state);
    const r = await orchestrator.run(input({ userText: text, state, pendingAction: { kind, status: "proposed" } }));
    expect([r.outcome, r.meta.preRouted, r.text]).toEqual(["answered", "action_card", typedReplyText({ kind, status: "proposed" })]);
    expect(r.text).toContain(`Use Approve or Reject on the ${card}.`);
    expect(r.text).not.toMatch(other);
    expect(llm.requests).toHaveLength(0);
    expect(execute).not.toHaveBeenCalled();
    expect([r.toolRecords, r.executed, r.cards, r.meta.toolCalls, r.meta.llmCalls]).toEqual([[], [], [], [], 0]);
    expect(untouched(mocks)).toBe(true);
    expect(r.state).toEqual(before);
  });

  it.each(["approving", "outcome_unknown"] as const)("%s: fixed wording that it is still being handled, nothing runs", async (status) => {
    const { llm, orchestrator, mocks } = watched();
    for (const text of ["yes", "confirm", "cancel", "👍", `approve ${HASH}`]) {
      const r = await orchestrator.run(input({ userText: text, pendingAction: { kind, status } }));
      expect([r.text, r.meta.preRouted]).toEqual([typedReplyText({ kind, status }), "action_card"]);
      expect(r.text).toContain(card.replace(" card", ""));
      expect(r.text).not.toMatch(other);
    }
    expect(llm.requests).toHaveLength(0);
    expect(untouched(mocks)).toBe(true);
  });

  it.each([
    "Can you confirm whether this charger is compatible?",
    "Can you explain how the owner approves a walk-in?",
    "Can I cancel an existing walk-in?",
    "Can you check whether this station has a free slot?",
    "Can you explain the booking fee?",
    "How do I cancel a booking?",
    "Please approve of my choice of station and show the cheapest one",
    "Do you confirm that charger 2 is free?",
  ])("the question %j is not an answer: it goes to normal handling, not to the card wording", async (text) => {
    expect(isDecisionReply(text)).toBe(false);
    const { llm, orchestrator } = watched([says("Here you go.")]);
    const r = await orchestrator.run(input({ userText: text, pendingAction: { kind, status: "proposed" } }));
    expect(r.meta.preRouted).not.toBe("action_card");
    expect(r.text).not.toBe(typedReplyText({ kind, status: "proposed" }));
    // How to cancel has one right answer, so it is fixed wording with no model call; the other questions go to the model.
    expect(llm.requests).toHaveLength(/cancel/i.test(text) ? 0 : 1);
  });

  it("an ordinary task with a request open still runs normally with read-only tools", async () => {
    const { llm, orchestrator, mocks } = watched([calls(call("find_compatible_stations", { sortBy: "cheapest" })), says("Here you go.")]);
    const r = await orchestrator.run(input({ userText: "Show me the cheapest station.", pendingAction: { kind, status: "proposed" } }));
    expect(r.meta.preRouted).toBeUndefined();
    expect(llm.requests.length).toBeGreaterThan(0);
    expect(Object.keys(mocks).filter((k) => mocks[k as keyof typeof mocks].mock.calls.length > 0)).not.toContain("createBooking");
  });
});

describe("with no request open, typed answers get no card wording (there is nothing to point at)", () => {
  it.each(["yes", "confirm", "cancel"])("%j", async (text) => {
    const { orchestrator } = watched([says("Hello!")]);
    const r = await orchestrator.run(input({ userText: text }));
    expect(r.meta.preRouted).not.toBe("action_card");
  });
});

describe("the kinds are never mixed up", () => {
  it("walk-in wording never calls a walk-in a booking, a slot or a reservation, and booking wording never calls a booking a walk-in", () => {
    const walkIn = [...Object.values(WALK_IN_TEMPLATES), ...STATUSES.map((status) => statusText({ kind: "walk_in", status }))];
    const booking = [TEMPLATES.USE_ACTION_CARD, TEMPLATES.ACTION_IN_PROGRESS, ...STATUSES.map((status) => statusText({ kind: "booking", status }))];
    for (const t of walkIn) {
      expect(t, t).toMatch(/walk-in/);
      expect(t, t).not.toMatch(/\b(booking|booked|slot|reserved|reservation)\b/i);
    }
    for (const t of booking) {
      expect(t, t).toMatch(/booking/);
      expect(t, t).not.toMatch(/walk[- ]?in/i);
    }
  });

  it("each kind's typed-reply wording differs and names its own card", () => {
    expect(typedReplyText({ kind: "booking", status: "proposed" })).toBe(TEMPLATES.USE_ACTION_CARD); // Phase 5e's, unchanged
    expect(typedReplyText({ kind: "booking", status: "approving" })).toBe(TEMPLATES.ACTION_IN_PROGRESS);
    expect(typedReplyText({ kind: "booking", status: "outcome_unknown" })).toBe(TEMPLATES.ACTION_IN_PROGRESS);
    expect(typedReplyText({ kind: "walk_in", status: "proposed" })).toBe("Typing a reply doesn't approve or reject a walk-in request. Use Approve or Reject on the walk-in card.");
    expect(typedReplyText({ kind: "walk_in", status: "approving" })).toBe(WALK_IN_TEMPLATES.ACTION_IN_PROGRESS);
    expect(typedReplyText({ kind: "walk_in", status: "outcome_unknown" })).toBe(WALK_IN_TEMPLATES.OUTCOME_UNKNOWN);
  });

  it("the booking wording of Phase 5e is exactly what it was", () => {
    expect(TEMPLATES.USE_ACTION_CARD).toBe("Typing a reply doesn't approve or reject a booking request. Use Approve or Reject on the booking card.");
    expect(TEMPLATES.ACTION_IN_PROGRESS).toBe("Your booking request is still being processed. The booking card shows its current status; typing a reply doesn't change it.");
  });
});

describe("what the assistant says of each state", () => {
  it.each(KINDS.flatMap((kind) => STATUSES.map((status) => [kind, status] as const)))("%s, %s: its own fixed sentence, which passes the grounding audit", (kind, status) => {
    const text = statusText({ kind, status });
    expect(text.length).toBeGreaterThan(20);
    expect(checkGrounding(text, []).ok, text).toBe(true);
    expect(allActionWording()).toContain(text);
  });

  it("every state of a kind has different wording (none is mistaken for another)", () => {
    for (const kind of KINDS) expect(new Set(STATUSES.map((status) => statusText({ kind, status }))).size).toBe(STATUSES.length);
  });

  it("a successful walk-in says the request was sent, and never owner acceptance, an allocated charger or started charging", () => {
    for (const walkInStatus of [undefined, "requested"]) {
      const t = statusText({ kind: "walk_in", status: "succeeded", ...(walkInStatus ? { walkInStatus } : {}) });
      expect(t).toMatch(/request was sent/);
      expect(t).toMatch(/owner still has to accept it and choose the charger/);
      expect(t).toMatch(/doesn't start charging/);
      expect(t).not.toMatch(/(has|have|was|been|is) (accepted|allocated|assigned|confirmed|started)/i);
      expect(t).not.toMatch(/charging (has )?(started|begun)/i);
    }
  });

  it("a walk-in EV Spot reported with another status says what EV Spot reported then, and where the current one is", () => {
    const t = statusText({ kind: "walk_in", status: "succeeded", walkInStatus: "accepted" });
    expect(t).toMatch(/EV Spot reported it as accepted at that time/);
    expect(t).toMatch(/walk-in card on the map shows its current status/);
    expect(statusText({ kind: "walk_in", status: "succeeded", walkInStatus: "mystery" })).toMatch(/reported it as in progress/);
  });

  it("an unknown outcome is still being checked: no success, no failure, and never a suggestion to ask again", () => {
    for (const t of [statusText({ kind: "walk_in", status: "outcome_unknown" }), WALK_IN_TEMPLATES.OUTCOME_UNKNOWN, statusText({ kind: "booking", status: "outcome_unknown" })]) {
      expect(t).toMatch(/still checking whether your (walk-in|booking) request went through/);
      expect(t).not.toMatch(/\b(was sent|wasn't sent|failed|succeeded|didn't|did not|nothing was)\b/i);
      expect(t).not.toMatch(/\b(again|another|new request|resend|retry|try)\b/i);
    }
  });

  it("states that sent nothing say so; states that sent something never say nothing was sent", () => {
    for (const kind of KINDS) {
      for (const status of ["stale", "failed_before_create", "rejected", "expired", "superseded"] as const)
        expect(statusText({ kind, status }), `${kind} ${status}`).toMatch(/Nothing was (sent|requested)|nothing was requested/);
      for (const status of ["succeeded", "outcome_unknown", "approving"] as const)
        expect(statusText({ kind, status }), `${kind} ${status}`).not.toMatch(/Nothing was (sent|requested)|nothing was requested/);
    }
    expect(statusText({ kind: "walk_in", status: "expired" })).toMatch(/expired before you approved it/);
    expect(statusText({ kind: "walk_in", status: "rejected" })).toMatch(/You rejected/);
  });

  it("a booking that went through says the station owner still needs to confirm it", () => {
    expect(statusText({ kind: "booking", status: "succeeded" })).toMatch(/station owner still needs to confirm it/);
  });

  it("the explanation of both processes (the capabilities text) is accurate for each kind", () => {
    const t = TEMPLATES.CAPABILITIES;
    expect(t).toMatch(/booking request is only sent when you .* Approve on the booking card/);
    expect(t).toMatch(/owner still needs to confirm it/);
    expect(t).toMatch(/walk-in request is only sent when you press Approve on the walk-in card/);
    expect(t).toMatch(/owner then has to accept it and choose the charger/);
    expect(t).toMatch(/no booking fee is taken/);
    expect(t).toMatch(/approving doesn't start charging/);
    expect(t).toMatch(/pay for the energy you actually use after charging/);
    expect(t).not.toMatch(/walk-in[^.]*\b(reserved|slot)\b/i);
    expect(checkGrounding(t, []).ok).toBe(true);
  });
});

describe("a question about how the request is going is answered from its real state, and only that", () => {
  const cases = KINDS.flatMap((kind) => STATUSES.map((status) => [kind, status] as const));

  it.each(cases)("%s, %s: fixed wording, no model, no tool, no EV Spot call, nothing changes", async (kind, status) => {
    const { llm, execute, mocks, orchestrator } = watched();
    const noun = kind === "walk_in" ? "walk-in request" : "booking";
    for (const text of [`What happened to my ${noun}?`, `Did my ${noun} go through?`, `what's the status of my ${noun}`]) {
      const r = await orchestrator.run(input({ userText: text, latestAction: { kind, status } satisfies ActionSummary }));
      expect([r.outcome, r.meta.preRouted, r.text]).toEqual(["answered", "action_status", statusText({ kind, status })]);
    }
    expect(llm.requests).toHaveLength(0);
    expect(execute).not.toHaveBeenCalled();
    expect(untouched(mocks)).toBe(true);
  });

  it.each([
    "Can I cancel my walk-in?",
    "Can you explain how the owner approves a walk-in?",
    "Can I cancel an existing walk-in?",
    "How does the booking fee work?",
    "What is the status of station 2?",
    "Is the second one free right now?",
    "Is my car compatible with the first one?",
    "Show me the booking slots for tomorrow",
    "What is a walk-in?",
    "Did the price change at station 3?",
  ])("not a status question, so it goes to normal handling: %j", async (text) => {
    expect(isActionStatusQuestion(text)).toBe(false);
    const { llm, orchestrator } = watched([says("Here you go.")]);
    const r = await orchestrator.run(input({ userText: text, latestAction: { kind: "walk_in", status: "succeeded" } }));
    expect(r.meta.preRouted).not.toBe("action_status");
    expect(llm.requests.length).toBeLessThanOrEqual(2);
  });

  it("without a request in the conversation there is nothing to report, so the question goes to normal handling", async () => {
    const { llm, orchestrator } = watched([says("Hello!")]);
    const r = await orchestrator.run(input({ userText: "What happened to my walk-in request?" }));
    expect(r.meta.preRouted).not.toBe("action_status");
    expect(llm.requests.length).toBeGreaterThan(0);
  });
});

describe("the model's own words cannot say what a walk-in's state is", () => {
  it.each([
    "Your walk-in was accepted.",
    "The owner accepted your request.",
    "Charging started at the station.",
    "A charger has been allocated to you.",
    "I sent your walk-in request.",
    "Your walk-in is approved.",
    "I rejected it for you.",
    "The walk-in request has been assigned a charger.",
  ])("a sentence like %j is dropped for fixed wording", (sentence) => {
    expect(guardModelSentence(sentence, []).ok).toBe(false);
  });

  it("an answer after a tool that tries one of them is replaced, with the tools' own results shown", async () => {
    const { orchestrator } = watched([calls(call("find_compatible_stations", { sortBy: "cheapest" })), says("Your walk-in was accepted and charging started.")]);
    const r = await orchestrator.run(input({ userText: "Show me the cheapest station." }));
    expect(r.text).not.toMatch(/accepted|charging started/i);
    expect(r.meta.guard).toMatch(/^claim:/);
  });

  it("a final reply that claims owner acceptance, an allocated charger or started charging fails the grounding audit", () => {
    for (const reply of [
      "The owner accepted your walk-in request.",
      "Your walk-in request was accepted.",
      "Your walk-in request has been allocated a charger.",
      "Charging has started.",
      "A charger was allocated for you.",
      "Your request is confirmed.",
    ])
      expect(checkGrounding(reply, []).ok, reply).toBe(false);
  });

  it("the system prompt keeps the typed-message rule and the walk-in grounding bullet, and states no walk-in facts of its own (Phase 6e.2)", () => {
    // Typed messages can never approve, reject or cancel anything: stated in one place, covering all three.
    expect(SYSTEM_PROMPT).toContain("chat messages never approve, reject or cancel anything.");
    expect(SYSTEM_PROMPT).toContain("Only the driver can send a booking request, by pressing Approve on the booking card.");
    expect(SYSTEM_PROMPT).toContain("Never say that anything was booked, confirmed, approved or paid.");
    // Owner acceptance and charging state are never claimed by the model.
    expect(SYSTEM_PROMPT).toContain("Never say that a walk-in was accepted, that a charger was allocated, or that charging started.");
    // The long "two kinds of request" and separate typed-reply bullets measurably pushed the 3B model to the wrong tools (A/B,
    // Phase 6e.2). The facts they carried now live only in the fixed wording, which the model cannot alter.
    expect(SYSTEM_PROMPT).not.toMatch(/two different kinds of request/);
    expect(SYSTEM_PROMPT).not.toMatch(/owner must accept it and choose the charger/);
    expect(SYSTEM_PROMPT.split("\n").filter((l) => /never (approve|reject|cancel)/i.test(l))).toHaveLength(1);
    expect(SYSTEM_PROMPT.length).toBeLessThan(2000);
    // Measured position: appended last it left the walk-in questions at 12/12 no-tool; mid-list it dropped to 4/10.
    expect(SYSTEM_PROMPT.endsWith("- Never say that a walk-in was accepted, that a charger was allocated, or that charging started.")).toBe(true);
  });
});

describe("'book it' with no request open", () => {
  it.each(["Book it.", "yes book it", "book this slot now", "ok, book"])("%j: fixed wording, no model, no tool", async (text) => {
    const { llm, orchestrator, mocks, execute } = watched();
    const r = await orchestrator.run(input({ userText: text }));
    expect([r.outcome, r.text, r.meta.preRouted]).toEqual(["fallback", TEMPLATES.CAPABILITIES, "nothing_to_book"]);
    expect(llm.requests).toHaveLength(0);
    expect(execute).not.toHaveBeenCalled();
    expect(untouched(mocks)).toBe(true);
  });

  it.each(["yes", "ok", "go ahead", "Book me a slot at station 2", "Show me the booking slots for tomorrow", "Can I book it?"])("%j is not that: it keeps its usual handling", (text) => {
    expect(isBookReply(text)).toBe(false);
  });

  it.each(KINDS)("with a %s request open, 'book it' still points at that request's card", async (kind) => {
    const { orchestrator } = watched();
    const r = await orchestrator.run(input({ userText: "Book it.", pendingAction: { kind, status: "proposed" } }));
    expect([r.meta.preRouted, r.text]).toEqual(["action_card", typedReplyText({ kind, status: "proposed" })]);
  });
});

describe("a question about cancelling a walk-in", () => {
  it.each(["Can I cancel an existing walk-in?", "Can I cancel my walk-in?", "How do I cancel the walk-in request?", "Can you cancel my walk in?"])(
    "%j: the app's own answer, whatever the model says, with no tool offered or run",
    async (text) => {
      const { llm, orchestrator, mocks, execute } = watched([calls(call("compare_stations", { stations: [1, 2] }))]);
      const r = await orchestrator.run(input({ userText: text, pendingAction: { kind: "walk_in", status: "proposed" } }));
      expect([r.outcome, r.text, r.meta.preRouted]).toEqual(["answered", WALK_IN_TEMPLATES.HOW_TO_CANCEL, "walk_in_cancel"]);
      expect(llm.requests).toHaveLength(0);
      expect(execute).not.toHaveBeenCalled();
      expect(untouched(mocks)).toBe(true);
      expect(checkGrounding(r.text, []).ok).toBe(true);
    },
  );

  it("is answered without the model, so it does not depend on the model being reachable", async () => {
    const { orchestrator } = watched([llmDown()]);
    const r = await orchestrator.run(input({ userText: "Can I cancel my walk-in?" }));
    expect([r.meta.llmCalls, r.meta.stopReason]).toEqual([0, undefined]);
    expect(r.text).toBe(WALK_IN_TEMPLATES.HOW_TO_CANCEL);
  });

  it.each(["cancel my walk-in", "Can I cancel a booking later?", "Can I cancel my walk-in and find another station?", "Show my walk-in, can I cancel it?"])(
    "%j is not that: it keeps its usual handling",
    (text) => {
      expect(isWalkInCancelQuestion(text)).toBe(false);
    },
  );
});
