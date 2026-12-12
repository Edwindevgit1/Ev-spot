import { describe, expect, it, vi } from "vitest";
import { call, calls, CAR_ID, driverSession, fakeEvSpotApi, S1, S2, S3, says, ScriptedLlm } from "../../../test/fakes.js";
import { createDriverTools } from "../tools/index.js";
import { isFollowUp, slotFollowUp } from "./followUps.js";
import { Orchestrator, type TurnInput } from "./orchestrator.js";
import type { RefState } from "./references.js";

const logger = { info: vi.fn(), warn: vi.fn(), error: vi.fn() };
const list = [
  { position: 1, stationId: S1, name: "Marine Drive Hub" },
  { position: 2, stationId: S2, name: "Kaloor Budget" },
  { position: 3, stationId: S3, name: "Fort Kochi Fast" },
];
/** A list, with free slots just shown for the second station today. */
const afterSlots = (): RefState => ({
  lastResults: list.map((r) => ({ ...r })),
  lastResultsAt: new Date(Date.now() - 60_000),
  lastSlots: { stationId: S2, name: "Kaloor Budget", date: "2026-12-10", at: new Date(Date.now() - 30_000) },
});

function setup(steps: ConstructorParameters<typeof ScriptedLlm>[0] = []) {
  const { api, mocks } = fakeEvSpotApi();
  const llm = new ScriptedLlm(steps);
  const orchestrator = new Orchestrator(llm, createDriverTools(api, logger), { maxIterations: 3, maxToolCalls: 4, llmTimeoutMs: 30_000 }, logger);
  const run = (userText: string, state: RefState, over: Partial<TurnInput> = {}) =>
    orchestrator.run({ driver: driverSession(), requestId: "r", userText, context: { selectedCarId: CAR_ID }, state, history: [], deadline: Date.now() + 60_000, ...over });
  return { llm, mocks, run };
}
const asked = (mocks: ReturnType<typeof fakeEvSpotApi>["mocks"]) => mocks.bookingSlots.mock.calls.map((c) => c[1]);

describe("a follow-up about the slots just shown", () => {
  it.each([
    ["What about tomorrow?", S2, "tomorrow"],
    ["and tomorrow?", S2, "tomorrow"],
    ["Any after 6 pm?", S2, "2026-12-10"],
    ["And the third one?", S3, "2026-12-10"],
    ["What about number 1 tomorrow?", S1, "tomorrow"],
  ])("%j reads that station and day, with no model call", async (text, stationId, date) => {
    const { llm, mocks, run } = setup();
    const r = await run(text, afterSlots());
    expect([r.meta.preRouted, llm.requests.length]).toEqual(["slots_follow_up", 0]);
    expect(asked(mocks)).toEqual([{ stationId, carId: CAR_ID, date }]);
    expect(r.cards.map((c) => c.type)).toEqual(["slots"]);
    expect(r.state.lastSlots?.stationId).toBe(stationId);
  });

  it("a time of day narrows the slots, and the reply says which time it listed", async () => {
    const { run } = setup();
    const r = await run("Any after 4 pm?", afterSlots()); // the fake's slots start at 3:00 and 4:00 pm India time
    expect(r.text).toContain("starting from 4:00 pm");
    expect(r.text).toContain("4:00 pm");
    expect(r.text).not.toContain("3:00 pm");
  });

  it("is remembered from a slot lookup the model asked for", async () => {
    const { run } = setup([calls(call("get_booking_slots", { station: 2, date: "today" })), says("Here you go.")]);
    const first = await run("What slots are free at the second one today?", { lastResults: list, lastResultsAt: new Date() });
    expect(first.state.lastSlots).toMatchObject({ stationId: S2, name: "Kaloor Budget" });
  });

  it("is forgotten once the driver looks at something else", async () => {
    const { run } = setup([calls(call("get_charger_availability", { stations: [1] })), says("Here you go.")]);
    const r = await run("Is the first one free right now?", afterSlots());
    expect(r.state.lastSlots).toBeUndefined();
  });

  it("a full question naming a station, before any slots were shown, is the model's to read", async () => {
    const { llm, run } = setup([calls(call("get_booking_slots", { station: 3, date: "today" })), says("Here you go.")]);
    await run("Any free slots today at the third one?", { lastResults: list, lastResultsAt: new Date() });
    expect(llm.requests.length).toBeGreaterThan(0);
  });

  it("'the other one' of two is the one not just shown", async () => {
    const two = { ...afterSlots(), lastResults: list.slice(0, 2) };
    const { mocks, run } = setup();
    await run("What about the other one?", two);
    expect(asked(mocks)).toEqual([{ stationId: S1, carId: CAR_ID, date: "2026-12-10" }]);
  });

  it.each([
    ["'the other one' of three", "What about the other one?", afterSlots()],
    ["a day with several stations and no slots shown yet", "What about tomorrow?", { lastResults: list, lastResultsAt: new Date() }],
  ])("%s: asks which station, reading nothing", async (_n, text, state) => {
    const { llm, mocks, run } = setup();
    const r = await run(text, state);
    expect([r.outcome, llm.requests.length]).toEqual(["clarification", 0]);
    expect(mocks.bookingSlots).not.toHaveBeenCalled();
  });

  it("slots shown too long ago are not assumed", async () => {
    const stale = afterSlots();
    stale.lastSlots!.at = new Date(Date.now() - 31 * 60_000);
    const { mocks, run } = setup();
    expect((await run("What about tomorrow?", stale)).outcome).toBe("clarification");
    expect(mocks.bookingSlots).not.toHaveBeenCalled();
  });
});

describe("small talk and other messages", () => {
  it.each(["Thanks!", "thanks for that", "Hi there", "good morning", "How are you?"])("%j stays small talk after results: no tools offered", async (text) => {
    const { llm, mocks, run } = setup([says("Happy to help.")]);
    const r = await run(text, afterSlots());
    expect(r.meta.preRouted).toBe("conversational");
    expect(llm.requests[0]!.tools).toBeUndefined();
    expect(mocks.bookingSlots).not.toHaveBeenCalled();
  });

  it("with nothing shown yet there is nothing to follow up", async () => {
    const { run } = setup([says("Hello!")]);
    expect((await run("What about tomorrow?", { lastResults: [] })).meta.preRouted).toBe("conversational");
  });

  it("a follow-up that is not only about slots goes to the model with its tools and the day last shown", async () => {
    const { llm, run } = setup([says("Sure.")]);
    await run("Show me more of those", afterSlots());
    expect(llm.requests[0]!.tools?.length).toBe(5);
    expect(JSON.stringify(llm.requests[0]!.messages)).toContain("Free slots were last shown for station 2 on 2026-12-10.");
  });

  it.each(["Is the second one free right now?", "What slots are free tomorrow at the second one?", "Compare all three of them.", "tomorrow is my birthday"])("%j is not a slot follow-up", (text) => {
    expect(slotFollowUp(text)).toBeNull();
  });

  it("thanks is never a follow-up", () => {
    expect(isFollowUp("Thanks, that one was helpful")).toBe(false);
  });
});
