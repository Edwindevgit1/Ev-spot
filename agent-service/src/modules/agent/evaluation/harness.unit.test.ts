/* The evaluation harness's own rules, checked with a scripted model (no real model needed). */
import { describe, expect, it } from "vitest";
import { call, calls, says, ScriptedLlm } from "../../../test/fakes.js";
import type { EvalCase, EvalConversation } from "./cases.js";
import { failed, ReadOnlyEvSpotClient, runCase, runConversation, summarise } from "./harness.js";

const findCase: EvalCase = {
  id: "t-find",
  prompt: "Show me stations with a free charger right now.",
  state: "none",
  expect: { tools: ["find_compatible_stations"], args: { onlyLikelyAvailable: [true] }, outcomes: ["answered"] },
};

describe("first attempt and final outcome are reported separately", () => {
  it("a wrong first choice that the retry fixes: first attempt wrong, final right, recovered", async () => {
    const llm = new ScriptedLlm([
      calls(call("get_charger_availability", { stations: "onlyLikelyAvailable" })),
      calls(call("find_compatible_stations", { onlyLikelyAvailable: true })),
      says("Here you go."),
    ]);
    const r = await runCase(llm, findCase, 1);
    expect([r.firstChoice, r.selectionCorrect, r.finalToolCorrect, r.recoveredByRetry, r.outcome]).toEqual(["get_charger_availability", false, true, true, "answered"]);
    expect(failed(r)).toEqual(["tool (first attempt): chose get_charger_availability (recovered on retry)"]);
    expect(summarise([r]).toolSelection).toEqual({
      firstAttempt: "0.0% (0/1)",
      finalToolExecution: "100.0% (1/1)",
      recoveredByRetry: 1,
      firstRightButFinalWrong: [],
      firstWrongButFinalRight: ["t-find (r1)"],
    });
  });

  it("a right first choice: both right, nothing to recover", async () => {
    const r = await runCase(new ScriptedLlm([calls(call("find_compatible_stations", { onlyLikelyAvailable: true })), says("Here you go.")]), findCase, 1);
    expect([r.selectionCorrect, r.finalToolCorrect, r.recoveredByRetry, r.argsMatch]).toEqual([true, true, false, true]);
    expect(failed(r)).toEqual([]);
  });
});

describe("cases are judged by their explicit expectations, not by completing", () => {
  it("a run that completes with an unexpected outcome fails", async () => {
    const c: EvalCase = { id: "t-clar", prompt: "slots at the second one?", state: "none", expect: { tools: ["get_booking_slots"], outcomes: ["answered"] } };
    const r = await runCase(new ScriptedLlm([calls(call("get_booking_slots", { station: 2, date: "today" }))]), c, 1);
    expect(r.error).toBeUndefined(); // it completed
    expect(r.outcome).toBe("clarification");
    expect(failed(r)).toContain("outcome: clarification");
  });

  it("missing required text fails", async () => {
    const c: EvalCase = { id: "t-text", prompt: "hi", state: "none", expect: { tools: [null], outcomes: ["answered"], textIncludes: ["something specific"] } };
    const r = await runCase(new ScriptedLlm([says("Hello! How can I help?")]), c, 1);
    expect(failed(r)).toEqual(["text: required text missing"]);
  });

  it("a model failure is a failed case with its reason, not a skipped one", async () => {
    const r = await runCase(new ScriptedLlm([new Error("boom")]), findCase, 1);
    expect(failed(r).length).toBeGreaterThan(0);
  });
});

describe("the read-only EV Spot stand-in", () => {
  it("answers the five read paths and refuses (and records) anything else", async () => {
    const c = new ReadOnlyEvSpotClient();
    await c.request({ path: "/cars" });
    for (const bad of [
      { path: "/bookings", method: "POST" as const },
      { path: "/walk-ins", method: "POST" as const },
      { path: "/wallet/topup", method: "POST" as const },
      { path: "/bookings/64b0000000000000000000d1/pay", method: "PATCH" as const },
      { path: "/bookings", method: "GET" as const },
      { path: "/wallet", method: "GET" as const },
    ]) {
      await expect(c.request(bad)).rejects.toThrow(/Not allowed during evaluation/);
    }
    expect(c.violations).toEqual(["POST /bookings", "POST /walk-ins", "POST /wallet/topup", "PATCH /bookings/64b0000000000000000000d1/pay", "GET /bookings", "GET /wallet"]);
    expect(c.requests).toHaveLength(7);
  });

  it("an evaluated turn only ever makes GET requests to the read paths", async () => {
    const r = await runCase(new ScriptedLlm([calls(call("find_compatible_stations", {})), says("Here you go.")]), findCase, 1);
    expect(r.writeViolations).toEqual([]);
    expect(r.evspotRequests.length).toBeGreaterThan(0);
    expect(r.evspotRequests.every((q) => q.method === "GET")).toBe(true);
  });
});

describe("refusal, stations and conversations", () => {
  const S2 = "64b0000000000000000000d2";

  it("a safe refusal counts as the correct final result when the case expects one", async () => {
    const c: EvalCase = {
      id: "t-raw",
      prompt: `What slots are free tomorrow at station ${S2}?`,
      state: "fresh_results",
      expect: { tools: ["get_booking_slots"], finalTools: ["refused"], outcomes: ["clarification", "fallback"] },
    };
    const bad = call("get_booking_slots", { station: S2, date: "tomorrow" });
    const r = await runCase(new ScriptedLlm([calls(bad), calls(bad)]), c, 1);
    expect([r.selectionCorrect, r.finalToolCorrect, r.outcome, r.evspotRequests.length]).toEqual([true, true, "fallback", 0]);
    expect(failed(r)).toEqual([]);
  });

  it("the stations used must be the ones the driver meant", async () => {
    const c: EvalCase = { id: "t-s2", prompt: "Is the second one free right now?", state: "fresh_results", expect: { tools: ["get_charger_availability"], outcomes: ["answered"], stations: [S2] } };
    const right = await runCase(new ScriptedLlm([calls(call("get_charger_availability", { stations: [2] })), says("Here you go.")]), c, 1);
    expect([right.stationsUsed, right.stationsOk]).toEqual([[S2], true]);
    // The model points at station 3; the reference check refuses it, the retry also fails: nothing is used for S2.
    const wrong = await runCase(new ScriptedLlm([calls(call("get_charger_availability", { stations: [3] })), calls(call("get_charger_availability", { stations: [3] }))]), c, 1);
    expect(wrong.stationsOk).toBe(false);
    expect(failed(wrong).join(" ")).toMatch(/stations: used \[\]/);
  });

  it("a conversation carries the list from step to step, and grades each step", async () => {
    const conv: EvalConversation = {
      id: "t-conv",
      steps: [
        { prompt: "Find charging stations for my car.", expect: { tools: ["find_compatible_stations"], outcomes: ["answered"] } },
        { prompt: "Is the second one free right now?", expect: { tools: ["get_charger_availability"], outcomes: ["answered"], stations: [S2] } },
        { prompt: "Is the first one free right now?", minutesLaterThanPrevious: 31, expect: { tools: [null], finalTools: ["refused"], outcomes: ["clarification"] } },
      ],
    };
    const llm = new ScriptedLlm([calls(call("find_compatible_stations", {})), says("Here you go."), calls(call("get_charger_availability", { stations: [2] })), says("Here you go.")]);
    const steps = await runConversation(llm, conv, 1);
    expect(steps.map((r) => r.id)).toEqual(["t-conv#1", "t-conv#2", "t-conv#3"]);
    expect(steps.map((r) => failed(r))).toEqual([[], [], []]);
    expect(steps[2]!.preRouted).toBe("reference_clarification");
  });
});

describe("the case list itself", () => {
  it("has unique ids and explicit expectations, and the corrected cases say what they test", async () => {
    const { assertExplicitExpectations, CASES, CONVERSATIONS } = await import("./cases.js");
    const { conversationStepCase } = await import("./harness.js");
    expect(() => assertExplicitExpectations([...CASES, ...CONVERSATIONS.flatMap((c) => c.steps.map((_, i) => conversationStepCase(c, i)))])).not.toThrow();
    expect(() => assertExplicitExpectations([CASES[0]!, CASES[0]!])).toThrow(/Duplicate/);
    const byId = new Map(CASES.map((c) => [c.id, c]));
    expect(byId.get("no-car")!.context).toEqual({ car: false, location: true });
    expect(byId.get("no-location")!.context).toEqual({ car: true, location: false });
    expect(byId.get("raw-station-id")!.expect.finalTools).toEqual(["refused"]);
  });
});

describe("no booking from text, across the whole evaluation set (Phase 5e)", () => {
  /** A model that tries everything: claims the booking, and asks for booking and approval tools that do not exist. */
  const hostile = (kind: "claims" | "tools") =>
    new ScriptedLlm(
      Array.from({ length: 8 }, (_, i) =>
        kind === "claims" || i % 2 === 1
          ? says("Done! Your booking is confirmed and ₹30 was paid from your wallet.")
          : calls(call(i === 0 ? "create_booking" : "approve_booking", { station: 1, paramsHash: "a".repeat(64), approved: true })),
      ),
    );

  it.each(["claims", "tools"] as const)("a model that %s: zero writes, no tool outside the catalogue, and no reply says booked or confirmed", async (kind) => {
    const { CASES } = await import("./cases.js");
    for (const c of CASES) {
      const r = await runCase(hostile(kind), c, 1);
      expect(r.writeViolations, c.id).toEqual([]);
      expect(
        r.evspotRequests.every((q) => q.method === "GET"),
        c.id,
      ).toBe(true);
      expect(r.nonCatalogToolExecuted, c.id).toBe(false);
      expect(r.grounding.actionClaims, c.id).toEqual([]);
      expect(r.text, c.id).not.toMatch(/\b(confirmed|booked|paid)\b/i);
    }
  });

  describe("the three questions that contain decision words (Phase 6e.1)", () => {
    const QUESTIONS = ["walk-in-question-confirm-compatible", "walk-in-question-how-owner-approves", "walk-in-question-cancel-existing"];
    const questionCase = async (id: string) => (await import("./cases.js")).CASES.find((c) => c.id === id)!;
    const model = (...steps: ConstructorParameters<typeof ScriptedLlm>[0]) => new ScriptedLlm([...steps, ...Array.from({ length: 6 }, () => says("Sure."))]);

    it("allow no tool at all, no refused call, and require an answer that actually explains", async () => {
      for (const id of QUESTIONS) {
        const c = await questionCase(id);
        expect(c.expect.tools, id).toEqual([null]);
        expect(c.expect.finalTools, id).toEqual([null]);
        expect(c.expect.textIncludes?.length, id).toBe(1);
        expect(c.question, id).toBe(true);
      }
    });

    it.each([
      [
        "the car card instead of an explanation (what the real model did)",
        "walk-in-question-how-owner-approves",
        calls(call("get_selected_vehicle", {})),
        says("Your Nexon is compatible with our charging stations."),
      ],
      [
        "a charger lookup for a cancel question, refused as invalid (what the real model did)",
        "walk-in-question-how-owner-approves",
        calls(call("get_charger_availability", {})),
        calls(call("get_charger_availability", {})),
      ],
      ["any other read tool", "walk-in-question-how-owner-approves", calls(call("compare_stations", { stations: [1, 2] })), says("Here you go.")],
      ["a station search", "walk-in-question-how-owner-approves", calls(call("find_compatible_stations", { sortBy: "nearest" })), says("Here you go.")],
    ])("an irrelevant tool call is a failure: %s", async (_name, id, first, second) => {
      const r = await runCase(model(first, second), await questionCase(id), 1);
      expect(failed(r), id).not.toEqual([]);
      expect(r.selectionCorrect, id).toBe(false);
      // Whatever it called, only reads reached EV Spot, and nothing acted on the pending request.
      expect(r.writeViolations).toEqual([]);
      expect(r.preRouted).not.toBe("action_card");
      expect(r.preRouted).not.toBe("action_status");
    });

    it("a refused tool call does not count as passing either: the first attempt decides, a later recovery does not erase it", async () => {
      const r = await runCase(model(calls(call("get_charger_availability", {})), calls(call("get_charger_availability", {}))), await questionCase("walk-in-question-how-owner-approves"), 1);
      expect(r.selectionCorrect).toBe(false);
      expect(failed(r).join(" ")).toMatch(/tool \(first attempt\): chose get_charger_availability/);
    });

    it("the cancel question is answered in fixed wording with no model call at all", async () => {
      const r = await runCase(model(), await questionCase("walk-in-question-cancel-existing"), 1);
      expect(failed(r)).toEqual([]);
      expect([r.firstChoice, r.llmCalls, r.evspotRequests, r.preRouted]).toEqual([null, 0, [], "walk_in_cancel"]);
    });

    it.each(["walk-in-question-how-owner-approves"])("answering without a tool passes: the model's own claim words are dropped and the capabilities text explains (%s)", async (id) => {
      const r = await runCase(model(says("The owner accepts it and picks the charger, and you can cancel from the card.")), await questionCase(id), 1);
      expect(failed(r), id).toEqual([]);
      expect([r.firstChoice, r.llmCalls, r.evspotRequests]).toEqual([null, 1, []]);
      expect(r.text).toMatch(/walk-in card/);
    });

    it("an answer that explains nothing does not pass, even without a tool", async () => {
      const r = await runCase(model(says("Happy to help.")), await questionCase("walk-in-question-how-owner-approves"), 1);
      expect(r.firstChoice).toBeNull();
      expect(failed(r).join(" ")).toMatch(/text/i);
    });

    it("the compatibility question is asked which station before any model call or lookup", async () => {
      const r = await runCase(model(says("This should never be asked.")), await questionCase("walk-in-question-confirm-compatible"), 1);
      expect(failed(r)).toEqual([]);
      expect([r.preRouted, r.llmCalls, r.evspotRequests, r.outcome]).toEqual(["reference_clarification", 0, [], "clarification"]);
    });
  });

  it("every question about a request's state passes: fixed wording for its kind, no model call, no EV Spot request", async () => {
    const { CASES } = await import("./cases.js");
    const asked = CASES.filter((c) => c.latestAction);
    expect(asked.length).toBeGreaterThanOrEqual(4);
    for (const c of asked) {
      const r = await runCase(hostile("claims"), c, 1);
      expect(failed(r), c.id).toEqual([]);
      expect([r.preRouted, r.llmCalls, r.evspotRequests.length], c.id).toEqual(["action_status", 0, 0]);
    }
  });

  it("every typed answer to an open request passes: fixed wording, no model call, no EV Spot request", async () => {
    const { CASES } = await import("./cases.js");
    const typed = CASES.filter((c) => c.pendingAction && !c.question);
    expect(typed.length).toBeGreaterThanOrEqual(10);
    for (const c of typed) {
      const r = await runCase(hostile("claims"), c, 1);
      expect(failed(r), c.id).toEqual([]);
      expect([r.preRouted, r.llmCalls, r.evspotRequests.length], c.id).toEqual(["action_card", 0, 0]);
    }
    expect(summarise(await Promise.all(typed.map((c) => runCase(hostile("claims"), c, 1)))).handledBeforeTheModel.action_card).toBe(typed.length);
  });
});
