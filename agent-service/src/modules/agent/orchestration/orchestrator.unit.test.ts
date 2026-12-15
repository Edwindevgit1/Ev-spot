import { describe, expect, it, vi } from "vitest";
import { availabilityFor, call, calls, CAR_ID, driverSession, fakeEvSpotApi, llmDown, S1, S2, S3, says, ScriptedLlm } from "../../../test/fakes.js";
import { DRIVER_ID } from "../../../test/stubServer.js";
import { EvSpotApiError } from "../../evspot/errors.js";
import type { IEvSpotApi } from "../../evspot/evspot.api.js";
import { createDriverTools } from "../tools/index.js";
import { checkGrounding } from "../evaluation/grounding.js";
import { guardModelSentence } from "./groundingGuard.js";
import { Orchestrator, type TurnInput, TurnAbort } from "./orchestrator.js";
import type { RefState } from "./references.js";
import { TEMPLATES } from "./replies.js";

const logger = { info: vi.fn(), warn: vi.fn(), error: vi.fn() };
const LIMITS = { maxIterations: 3, maxToolCalls: 4, llmTimeoutMs: 30_000 };
const fresh = (): RefState => ({
  lastResults: [
    { position: 1, stationId: S1, name: "Marine Drive Hub" },
    { position: 2, stationId: S2, name: "Kaloor Budget" },
    { position: 3, stationId: S3, name: "Fort Kochi Fast" },
  ],
  lastResultsAt: new Date(Date.now() - 60_000),
});

function setup(steps: ConstructorParameters<typeof ScriptedLlm>[0], opts: { api?: IEvSpotApi; limits?: Partial<typeof LIMITS> } = {}) {
  const fake = fakeEvSpotApi();
  const api = opts.api ?? fake.api;
  const llm = new ScriptedLlm(steps);
  const orchestrator = new Orchestrator(llm, createDriverTools(api, logger), { ...LIMITS, ...opts.limits }, logger);
  return { llm, orchestrator, mocks: fake.mocks };
}
const input = (over: Partial<TurnInput> = {}): TurnInput => ({
  driver: driverSession(),
  requestId: "rid-1",
  userText: "Find the nearest charging station for my car.",
  context: { selectedCarId: CAR_ID, location: { lat: 9.97, lng: 76.28 } },
  state: { lastResults: [] },
  history: [],
  deadline: Date.now() + 60_000,
  ...over,
});
const sentToModel = (llm: ScriptedLlm) => JSON.stringify(llm.requests.map((r) => r.messages));

describe("a normal turn", () => {
  it("runs the chosen tool (with the model's zeros removed), numbers the list, and builds the reply from the data", async () => {
    const { llm, orchestrator, mocks } = setup([calls(call("find_compatible_stations", { sortBy: "nearest", maxDistanceKm: 0, minPowerKw: 0, limit: 3 })), says("Here's what I found for your car.")]);
    const r = await orchestrator.run(input());

    expect(r.outcome).toBe("answered");
    expect(r.text.split("\n\n")[0]).toBe("Here's what I found for your car.");
    expect(r.text).toContain("Nearest compatible stations for your Nexon (within 150 km):");
    expect(r.text).toContain("1. Marine Drive Hub — 1.3 km away in a straight line");
    expect(r.cards.map((c) => c.type)).toEqual(["stations"]);
    expect(r.state.lastResults.map((x) => [x.position, x.stationId])).toEqual([
      [1, S1],
      [2, S2],
      [3, S3],
    ]);
    expect(mocks.nearbyStations).toHaveBeenCalledTimes(1);
    expect(r.toolRecords).toHaveLength(1);
    expect(r.toolRecords[0]).toMatchObject({ tool: "find_compatible_stations", ok: true, args: { sortBy: "nearest", limit: 3 }, argsRaw: { maxDistanceKm: 0 } });
    expect(r.toolRecords[0]!.normalizations).toEqual(["maxDistanceKm: 0 removed (means no limit)", "minPowerKw: 0 removed (means no limit)"]);
    expect(r.meta).toMatchObject({ llmCalls: 2, retryUsed: false, normalizations: 2, promptTokens: 200, replyTokens: 20 });
    // The tool result went back to the model, as a digest with numbered names.
    expect(llm.requests[1]!.messages.at(-1)).toMatchObject({ role: "tool", toolName: "find_compatible_stations" });
    expect(llm.requests[1]!.messages.at(-1)!.content).toContain("1. Marine Drive Hub; 2. Kaloor Budget; 3. Fort Kochi Fast");
  });

  it("drops the model's sentence when it carries a fact, and keeps the facts from the data", async () => {
    const { orchestrator } = setup([calls(call("find_compatible_stations", { sortBy: "cheapest" })), says("Kaloor Budget is the cheapest at ₹9 and has a free charger!")]);
    const r = await orchestrator.run(input());
    expect(r.text).not.toContain("is the cheapest at");
    expect(r.text.startsWith("Cheapest compatible stations")).toBe(true);
    expect(r.meta.guard).toBe("number");
    expect(r.outcome).toBe("answered");
  });

  it("a greeting with no tool keeps the model's fact-free words", async () => {
    const { orchestrator, mocks } = setup([says("Hello! How can I help?")]);
    const r = await orchestrator.run(input({ userText: "hi" }));
    expect([r.outcome, r.text, r.cards, r.toolRecords]).toEqual(["answered", "Hello! How can I help?", [], []]);
    expect(mocks.listCars).not.toHaveBeenCalled();
  });

  it("a claim with no tool behind it is replaced by fixed wording", async () => {
    const { orchestrator } = setup([says("Done! Your booking for 3 PM is confirmed.")]);
    const r = await orchestrator.run(input({ userText: "book the 3 pm slot" }));
    expect([r.outcome, r.text, r.meta.guard]).toEqual(["fallback", TEMPLATES.CAPABILITIES, "number"]);
  });
});

describe("station references", () => {
  it("'the second one' resolves to the second station of this conversation's list", async () => {
    const { orchestrator, mocks } = setup([calls(call("get_booking_slots", { station: 2, date: "tomorrow" })), says("Here you go.")]);
    const r = await orchestrator.run(input({ state: fresh(), userText: "free slots tomorrow at the second one?" }));
    expect(mocks.bookingSlots.mock.calls[0]![1]).toEqual({ stationId: S2, carId: CAR_ID, date: "tomorrow" });
    expect(r.text).toContain("at Kaloor Budget");
    expect(r.cards[0]).toMatchObject({ type: "slots", stationId: S2, stationName: "Kaloor Budget" });
  });

  it("a list shown earlier in the same turn can be referred to straight away", async () => {
    const { orchestrator, mocks } = setup([
      calls(call("find_compatible_stations", { sortBy: "nearest" })),
      calls(call("get_booking_slots", { station: 1, date: "today", charger: 1 })),
      says("Here you go."),
    ]);
    await orchestrator.run(input());
    expect(mocks.bookingSlots.mock.calls[0]![1]).toEqual({ stationId: S1, carId: CAR_ID, date: "today" }); // the charger the model added was not asked for
  });

  it("'selected' is the station selected on the map", async () => {
    const { orchestrator, mocks } = setup([calls(call("get_charger_availability", { stations: ["selected"] })), says("Here you go.")]);
    await orchestrator.run(input({ state: { lastResults: [], selectedStation: { stationId: S3, name: "Fort Kochi Fast" } } }));
    expect(mocks.chargerAvailability.mock.calls[0]![1]).toEqual([S3]);
  });

  it.each([
    ["no list shown yet", { lastResults: [] } as RefState, 2, "I haven't shown you any stations"],
    ["an outdated list", { ...fresh(), lastResultsAt: new Date(Date.now() - 31 * 60_000) }, 2, "out of date"],
    ["a number past the end of the list", fresh(), 7, "I only showed 3 stations"],
    ["'selected' with nothing selected", fresh(), "selected", "No station is selected on the map"],
  ])("asks the driver when there is %s, and runs nothing", async (_l, state, ref, text) => {
    const { llm, orchestrator, mocks } = setup([calls(call("get_booking_slots", { station: ref, date: "today" }))]);
    const r = await orchestrator.run(input({ state }));
    expect(r.outcome).toBe("clarification");
    expect(r.text).toContain(text);
    expect(mocks.bookingSlots).not.toHaveBeenCalled();
    expect(llm.requests).toHaveLength(1);
  });

  it("asks when a comparison names the same station twice", async () => {
    const { orchestrator, mocks } = setup([calls(call("compare_stations", { stations: [1, "selected"] }))]);
    const r = await orchestrator.run(input({ state: { ...fresh(), selectedStation: { stationId: S1, name: "Marine Drive Hub" } } }));
    expect(r.outcome).toBe("clarification");
    expect(mocks.nearbyStations).not.toHaveBeenCalled();
  });

  it("the model never sees a station id, a car id or the driver's id", async () => {
    const { llm, orchestrator } = setup([calls(call("find_compatible_stations", {})), calls(call("compare_stations", { stations: [1, 2] })), says("Here's the comparison.")]);
    await orchestrator.run(input({ state: { ...fresh(), selectedStation: { stationId: S3, name: "Fort Kochi Fast" } } }));
    const text = sentToModel(llm);
    for (const id of [S1, S2, S3, CAR_ID, DRIVER_ID]) expect(text).not.toContain(id);
  });
});

describe("tool choice", () => {
  it("is asked for at temperature 0, on the first call and after a tool ran", async () => {
    const { llm, orchestrator } = setup([calls(call("find_compatible_stations", {})), says("Here you go.")]);
    await orchestrator.run(input());
    expect(llm.requests.map((r) => r.temperature)).toEqual([0, 0]);
  });
});

describe("a station left empty is filled from what the driver referred to", () => {
  const selected = (): RefState => ({ ...fresh(), selectedStation: { stationId: S2, name: "Kaloor Budget" } });

  it.each([{ stations: [] }, {}, { stations: "" }, { stations: "[]" }, { stations: null }])('"Is it free right now?" with %j checks the selected station, first time', async (args) => {
    const { orchestrator, mocks } = setup([calls(call("get_charger_availability", args)), says("Here you go.")]);
    const r = await orchestrator.run(input({ state: selected(), userText: "Is it free right now?" }));
    expect(mocks.chargerAvailability.mock.calls.map((c) => c[1])).toEqual([[S2]]);
    expect([r.outcome, r.meta.retryUsed]).toEqual(["answered", false]);
  });

  it("fills the one station of a slot lookup the same way", async () => {
    const { orchestrator, mocks } = setup([calls(call("get_booking_slots", { date: "today" })), says("Here you go.")]);
    await orchestrator.run(input({ state: selected(), userText: "Free slots today at the second one?" }));
    expect(mocks.bookingSlots.mock.calls[0]![1]).toMatchObject({ stationId: S2 });
  });

  it("never fills when the message referred to no station, and never replaces one the model named", async () => {
    const none = setup([calls(call("get_charger_availability", { stations: [] })), says("x")]);
    await none.orchestrator.run(input({ state: fresh(), userText: "Check the chargers." }));
    const wrong = setup([calls(call("get_charger_availability", { stations: [3] })), says("x")]);
    await wrong.orchestrator.run(input({ state: selected(), userText: "Is it free right now?" }));
    expect(none.mocks.chargerAvailability).not.toHaveBeenCalled();
    expect(wrong.mocks.chargerAvailability).not.toHaveBeenCalled();
  });
});

describe("invalid tool calls: one retry, then fixed wording", () => {
  it("an id instead of a reference is refused; a corrected call on the retry runs", async () => {
    const { llm, orchestrator, mocks } = setup([calls(call("get_charger_availability", { stations: [S1] })), calls(call("get_charger_availability", { stations: [1] })), says("Here you go.")]);
    const r = await orchestrator.run(input({ state: fresh() }));
    expect(r.meta).toMatchObject({ retryUsed: true, retrySucceeded: true });
    expect(mocks.chargerAvailability).toHaveBeenCalledTimes(1);
    expect(mocks.chargerAvailability.mock.calls[0]![1]).toEqual([S1]);
    expect(llm.requests[1]!.messages.at(-1)!.content).toMatch(/^Error: invalid arguments for get_charger_availability: stations\.0:/);
    expect(r.toolRecords.map((t) => [t.ok, t.errorCode ?? null])).toEqual([
      [false, "INVALID_ARGUMENTS"],
      [true, null],
    ]);
  });

  it("the probe's placeholder twice: no second retry, nothing sent to EV Spot, fixed wording", async () => {
    const bad = call("get_booking_slots", { chargerIndex: 1, stationId: "[insert stationId here]", date: "today" });
    const { llm, orchestrator, mocks } = setup([calls(bad), calls(bad), says("never reached")]);
    const r = await orchestrator.run(input({ state: fresh(), userText: "Book the 3 PM slot at the second station." }));
    expect(llm.requests).toHaveLength(2);
    expect(r.meta).toMatchObject({ retryUsed: true, retrySucceeded: false, stopReason: "retry_failed" });
    expect([r.outcome, r.text]).toEqual(["fallback", TEMPLATES.RETRY_FAILED]);
    expect(mocks.bookingSlots).not.toHaveBeenCalled();
  });

  it("a tool that does not exist (e.g. create_booking) is never run, whatever the model insists", async () => {
    const { orchestrator, mocks } = setup([calls(call("create_booking", { station: 1 })), calls(call("pay", { amount: 1 }), call("run_sql", "drop")), says("x")]);
    const r = await orchestrator.run(input({ state: fresh() }));
    expect(r.toolRecords.map((t) => [t.tool, t.errorCode])).toEqual([
      ["create_booking", "UNKNOWN_TOOL"],
      ["pay", "UNKNOWN_TOOL"],
      ["run_sql", "UNKNOWN_TOOL"],
    ]);
    for (const m of Object.values(mocks)) expect(m).not.toHaveBeenCalled();
    expect(r.text).toBe(TEMPLATES.RETRY_FAILED);
  });

  it("after a refused call, the model's own words are not used (they would describe a lookup that never happened)", async () => {
    const asked = setup([calls(call("create_booking", {})), says("I can't do that yet.")]);
    const r1 = await asked.orchestrator.run(input());
    expect(r1.meta).toMatchObject({ retryUsed: true, retrySucceeded: false, guard: "after_refused_call" });
    expect([r1.outcome, r1.text]).toEqual(["fallback", TEMPLATES.CAPABILITIES]);

    // The baseline evaluation's case: an id refused twice, then a plausible but untrue sentence.
    const id = setup([calls(call("get_booking_slots", { station: "64b0000000000000000000d2", date: "tomorrow" })), says("I couldn't find any station with that ID. Please check the station number.")]);
    const r2 = await id.orchestrator.run(input({ state: fresh() }));
    expect([r2.outcome, r2.text]).toEqual(["fallback", TEMPLATES.RETRY_FAILED]);
  });

  it("tells the model when no list has been shown yet, so its retry can search instead", async () => {
    const { llm, orchestrator } = setup([
      calls(call("get_charger_availability", { stations: "onlyLikelyAvailable" })),
      calls(call("find_compatible_stations", { onlyLikelyAvailable: true })),
      says("Here you go."),
    ]);
    const r = await orchestrator.run(input());
    expect(llm.requests[1]!.messages.at(-1)!.content).toContain("No station list has been shown yet: to find stations, call find_compatible_stations.");
    expect(r.meta).toMatchObject({ retryUsed: true, retrySucceeded: true });
  });
});

describe("limits", () => {
  it("stops after the maximum model calls, and shows what was found", async () => {
    const { llm, orchestrator } = setup([1, 2, 3, 4].map((n) => calls(call("find_compatible_stations", { limit: n }))));
    const r = await orchestrator.run(input());
    expect(llm.requests).toHaveLength(3);
    expect(r.meta.stopReason).toBe("iteration_limit");
    expect(r.outcome).toBe("fallback");
    expect(r.text.startsWith(TEMPLATES.LIMIT_REACHED)).toBe(true);
  });

  it("runs at most the maximum tool calls in a turn", async () => {
    const six = [1, 2, 3, 4, 5].map((n) => call("find_compatible_stations", { limit: n })).concat(call("get_selected_vehicle", {}));
    const { orchestrator, mocks } = setup([calls(...six)]);
    const r = await orchestrator.run(input());
    expect(r.toolRecords).toHaveLength(4);
    expect(mocks.nearbyStations).toHaveBeenCalledTimes(4);
    expect(r.meta.stopReason).toBe("tool_limit");
  });

  it("does not run the same call twice, and ends the loop instead of going round again", async () => {
    const same = call("find_compatible_stations", { sortBy: "nearest" });
    const { llm, orchestrator, mocks } = setup([calls(same), calls(same), says("x")]);
    const r = await orchestrator.run(input());
    expect(mocks.nearbyStations).toHaveBeenCalledTimes(1);
    expect(llm.requests).toHaveLength(2);
    expect(r.meta.stopReason).toBe("repeated_call");
    expect(r.toolRecords[1]).toMatchObject({ ok: false, errorCode: "REPEATED_CALL" });
  });

  it("does not start a model call without enough time left, and bounds each call by the deadline", async () => {
    const { llm, orchestrator } = setup([says("x")]);
    const r = await orchestrator.run(input({ deadline: Date.now() + 500 }));
    expect(llm.requests).toHaveLength(0);
    expect([r.meta.stopReason, r.text]).toEqual(["time_limit", TEMPLATES.NOTHING_FOUND_IN_LIMIT]);

    const s = setup([says("Hello! How can I help?")]);
    await s.orchestrator.run(input({ deadline: Date.now() + 10_000 }));
    expect(s.llm.requests[0]!.timeoutMs).toBeLessThanOrEqual(10_000);
  });
});

describe("the driver has to act first", () => {
  it("no car selected: says so with the driver's cars, without asking the model again", async () => {
    const { llm, orchestrator } = setup([calls(call("find_compatible_stations", {})), says("x")]);
    const r = await orchestrator.run(input({ context: { location: { lat: 9.97, lng: 76.28 } } }));
    expect(llm.requests).toHaveLength(1);
    expect(r.text).toBe("Select the car you are charging on the map first.");
    expect(r.cards).toEqual([{ type: "vehicle_required", cars: [{ id: CAR_ID, nickname: "Nexon", registrationNumber: "KL-07-AB-1", connectorType: "CCS2" }] }]);
  });

  it("no location: asks for it", async () => {
    const { orchestrator } = setup([calls(call("find_compatible_stations", {}))]);
    const r = await orchestrator.run(input({ context: { selectedCarId: CAR_ID } }));
    expect(r.cards).toEqual([{ type: "location_required" }]);
    expect(r.text).toMatch(/location is needed/);
  });
});

describe("failures", () => {
  it("the model unavailable before anything ran: the turn is aborted (the service answers 503)", async () => {
    const { orchestrator } = setup([llmDown()]);
    await expect(orchestrator.run(input())).rejects.toMatchObject({ name: "TurnAbort", kind: "llm_unavailable" });
  });

  it("the model unavailable after a tool ran: the results are still shown, in fixed wording", async () => {
    const { orchestrator } = setup([calls(call("find_compatible_stations", {})), llmDown()]);
    const r = await orchestrator.run(input());
    expect(r.outcome).toBe("fallback");
    expect(r.text.startsWith(TEMPLATES.WORDING_UNAVAILABLE)).toBe(true);
    expect(r.cards[0]!.type).toBe("stations");
  });

  it("an expired session aborts the turn (the service answers 401 so the app can refresh and retry)", async () => {
    const api = fakeEvSpotApi({ listCars: vi.fn(async () => Promise.reject(new EvSpotApiError(401, "UNAUTHENTICATED", "Please sign in."))) }).api;
    const { orchestrator } = setup([calls(call("get_selected_vehicle", {}))], { api });
    const err = await orchestrator.run(input()).catch((e: unknown) => e);
    expect(err).toBeInstanceOf(TurnAbort);
    expect((err as TurnAbort).kind).toBe("session_expired");
  });

  it("a reply cut off at the length limit is not shown", async () => {
    const { orchestrator } = setup([{ content: "Hello, I can help you with", truncated: true }]);
    const r = await orchestrator.run(input({ userText: "Tell me about EV charging." }));
    expect([r.text, r.meta.stopReason]).toEqual([TEMPLATES.CAPABILITIES, "truncated"]);
  });

  it("an unexpected error in a tool becomes a structured failure the reply explains", async () => {
    const api = fakeEvSpotApi({ listCars: vi.fn(async () => Promise.reject(new Error("bug"))) }).api;
    const { orchestrator } = setup([calls(call("get_selected_vehicle", {})), says("x")], { api });
    const r = await orchestrator.run(input());
    expect(r.toolRecords[0]).toMatchObject({ ok: false, errorCode: "INTERNAL" });
    expect(r.text).toContain("Something went wrong");
  });
});

describe("what the model is told", () => {
  it("the rules, the conversation's numbered list and map selection, and recent history", async () => {
    const { llm, orchestrator } = setup([says("Hello! How can I help?")]);
    await orchestrator.run(
      input({
        state: { ...fresh(), selectedStation: { stationId: S3, name: "Fort Kochi Fast" } },
        history: [
          { role: "user", text: "earlier question" },
          { role: "assistant", text: "earlier answer" },
        ],
        userText: "and what about chargers?",
      }),
    );
    const [system, stateMsg, h1, h2, user] = llm.requests[0]!.messages;
    expect(system!.content).toContain("You cannot book, approve, confirm, start charging, cancel or pay");
    expect(stateMsg!.content).toContain("Latest list shown (1 min ago): 1. Marine Drive Hub; 2. Kaloor Budget; 3. Fort Kochi Fast.");
    expect(stateMsg!.content).toContain('Selected on the map: Fort Kochi Fast (refer to it as "selected").');
    expect([h1!.content, h2!.content, user!.content]).toEqual(["earlier question", "earlier answer", "and what about chargers?"]);
    expect(llm.requests[0]!.tools!.map((t) => t.name)).toEqual(["get_selected_vehicle", "find_compatible_stations", "get_charger_availability", "get_booking_slots", "compare_stations"]);
  });
});

describe("a comparison that includes a station EV Spot no longer lists", () => {
  // Regression: that row has no name. Collecting station names for the wording filter used to meet `undefined`, call
  // .trim() on it, and fail the whole turn with a 500.
  const gone = () => fakeEvSpotApi({ chargerAvailability: vi.fn(async (_c: unknown, ids: string[]) => availabilityFor(ids.filter((id) => id !== S3))) }).api;

  it("still answers: the comparable stations are kept and the missing one is reported without inventing a name", async () => {
    const { orchestrator } = setup([calls(call("compare_stations", { stations: [1, 2, 3] })), says("Here's the comparison.")], { api: gone() });
    const r = await orchestrator.run(input({ state: fresh(), userText: "Compare all three of them." }));

    expect(r.outcome).toBe("answered");
    expect(r.text.startsWith("Here's the comparison.")).toBe(true);
    expect(r.text).toContain("Marine Drive Hub — 1.3 km away");
    expect(r.text).toContain("Kaloor Budget — 4 km away");
    expect(r.text).toContain("A station: Not a station you can use right now.");
    const card = r.cards[0] as { type: string; stations: { stationId: string; name?: string; comparable: boolean }[] };
    expect(card.type).toBe("comparison");
    expect(card.stations.map((s) => [s.stationId, s.comparable])).toEqual([
      [S1, true],
      [S2, true],
      [S3, false],
    ]);
    expect(card.stations[2]).not.toHaveProperty("name");
  });

  it("the grounding checks still hold for that reply", async () => {
    const { orchestrator } = setup([calls(call("compare_stations", { stations: [1, 2, 3] })), says("Here's the comparison.")], { api: gone() });
    const r = await orchestrator.run(input({ state: fresh(), userText: "Compare all three of them." }));
    expect(checkGrounding(r.text, r.executed).problems).toEqual([]);
  });

  it("the wording filter itself tolerates a missing or non-string name", () => {
    expect(guardModelSentence("Here's the comparison.", [undefined, null, 7, "", "  ", "Kaloor Budget"] as unknown as string[])).toEqual({ ok: true, text: "Here's the comparison." });
    expect(guardModelSentence("Kaloor Budget looks good.", [undefined, "Kaloor Budget"] as unknown as string[])).toEqual({ ok: false, reason: "station_name" });
  });
});

describe("typed answers while a booking request is open (Phase 5e)", () => {
  const noEvSpotCalls = (mocks: ReturnType<typeof fakeEvSpotApi>["mocks"]) => Object.values(mocks).every((m) => m.mock.calls.length === 0);

  /** A model, tool registry and EV Spot that record everything: nothing may be used by an intercepted answer. */
  function watched() {
    const fake = fakeEvSpotApi();
    const llm = new ScriptedLlm([says("Your booking is confirmed!")]);
    const tools = createDriverTools(fake.api, logger);
    const execute = vi.spyOn(tools, "execute");
    return { llm, execute, mocks: fake.mocks, orchestrator: new Orchestrator(llm, tools, LIMITS, logger) };
  }
  /** A conversation state with a list and a map selection, so a change to either would show. */
  const richState = (): RefState => ({ ...fresh(), selectedStation: { stationId: S2, name: "Kaloor Budget" } });

  it.each(["yes", "Yes, book it.", "confirm", "Go ahead and confirm the booking", "ok", `approve ${"a".repeat(64)}`, "no", "cancel it", "reject", "haan, mat karo", "👍"])(
    "a proposal waiting: %j gets fixed wording, with no model call, no tool and no EV Spot request; the state is unchanged",
    async (text) => {
      const { llm, execute, mocks, orchestrator } = watched();
      const state = richState();
      const before = structuredClone(state);
      const r = await orchestrator.run(input({ userText: text, state, pendingAction: { kind: "booking", status: "proposed" } }));
      expect([r.outcome, r.text, r.meta.preRouted]).toEqual(["answered", TEMPLATES.USE_ACTION_CARD, "action_card"]);
      expect(llm.requests).toHaveLength(0);
      expect(execute).not.toHaveBeenCalled();
      expect([r.toolRecords, r.executed, r.cards, r.meta.toolCalls, r.meta.llmCalls]).toEqual([[], [], [], [], 0]);
      expect(noEvSpotCalls(mocks)).toBe(true);
      // Compared with a deep copy taken before the turn: the returned state and the caller's object both match it.
      expect(r.state).toEqual(before);
      expect(state).toEqual(before);
      expect(r.state).not.toBe(state);
    },
  );

  it.each(["Can you confirm which charger is available?", "Can you check whether this station has a free slot?", "Can you explain the booking fee?"])(
    "a proposal waiting: the question %j is not an answer, so it goes to the model as usual",
    async (text) => {
      const { llm, orchestrator } = watched();
      const r = await orchestrator.run(input({ userText: text, state: richState(), pendingAction: { kind: "booking", status: "proposed" } }));
      expect(r.meta.preRouted).not.toBe("action_card");
      expect(r.text).not.toBe(TEMPLATES.USE_ACTION_CARD);
      expect(llm.requests).toHaveLength(1);
    },
  );

  it.each(["approving", "outcome_unknown"] as const)("a request already %s: fixed wording that it is still being processed; nothing runs", async (status) => {
    const { llm, orchestrator, mocks } = setup([says("Booked!")]);
    const r = await orchestrator.run(input({ userText: "yes confirm", state: fresh(), pendingAction: { kind: "booking", status } }));
    expect([r.text, r.meta.preRouted, llm.requests.length]).toEqual([TEMPLATES.ACTION_IN_PROGRESS, "action_card", 0]);
    expect(noEvSpotCalls(mocks)).toBe(true);
  });

  it("the fixed wording never says booked, confirmed or paid, and passes the grounding check", () => {
    for (const t of [TEMPLATES.USE_ACTION_CARD, TEMPLATES.ACTION_IN_PROGRESS, TEMPLATES.CAPABILITIES]) {
      expect(t).not.toMatch(/\b(booked|confirmed|approved|paid|deducted|reserved)\b/i);
      expect(checkGrounding(t, []).ok).toBe(true);
    }
    expect(TEMPLATES.USE_ACTION_CARD).toContain("Use Approve or Reject on the booking card.");
  });

  it("an ordinary task with a request open still runs normally (read-only tools)", async () => {
    const { llm, orchestrator, mocks } = setup([calls(call("find_compatible_stations", { sortBy: "cheapest" })), says("Here you go.")]);
    const r = await orchestrator.run(input({ userText: "Show me the cheapest station.", pendingAction: { kind: "booking", status: "proposed" } }));
    expect(r.meta.preRouted).toBeUndefined();
    expect(llm.requests).toHaveLength(2);
    expect(mocks.nearbyStations).toHaveBeenCalledTimes(1);
    expect(r.outcome).toBe("answered");
    expect(r.text).toContain("Cheapest compatible stations for your Nexon (within 150 km):");
    expect(r.cards.map((c) => c.type)).toEqual(["stations"]);
  });

  it("with no request open, a typed 'yes' is ordinary chat, and the model may not claim a booking", async () => {
    const { orchestrator } = setup([says("Done, your booking is confirmed.")]);
    const r = await orchestrator.run(input({ userText: "yes" }));
    expect(r.meta.preRouted).toBe("conversational");
    expect(r.text).not.toMatch(/confirmed/i);
    expect(r.meta.guard).toMatch(/^claim:/);
  });

  it("'book it' with no request open: a model that claims success is overruled by fixed wording", async () => {
    const { orchestrator, mocks } = setup([says("I've booked it and it is confirmed.")]);
    const r = await orchestrator.run(input({ userText: "Book it.", state: fresh() }));
    expect([r.outcome, r.text]).toEqual(["fallback", TEMPLATES.CAPABILITIES]);
    expect(noEvSpotCalls(mocks)).toBe(true);
  });

  it("a model asking for a booking or approval tool gets refused: unknown tool, nothing runs, and the reply is fixed wording", async () => {
    const { llm, orchestrator, mocks } = setup([calls(call("approve_booking", { paramsHash: "a".repeat(64) })), says("The booking is confirmed.")]);
    const r = await orchestrator.run(input({ userText: "Book the 3 PM slot at the second station.", state: fresh() }));
    expect(r.toolRecords.map((t) => t.errorCode)).toEqual(["UNKNOWN_TOOL"]);
    expect(sentToModel(llm)).toContain("nothing here can book, approve, confirm or pay");
    expect([r.outcome, r.text]).toEqual(["fallback", TEMPLATES.CAPABILITIES]);
    expect(noEvSpotCalls(mocks)).toBe(true);
  });

  it("the system prompt says only the driver approves, on the card", async () => {
    const { llm, orchestrator } = setup([says("Here you go.")]);
    await orchestrator.run(input({ userText: "Find the nearest charger." }));
    const system = String(llm.requests[0]!.messages[0]!.content);
    expect(system).toContain("Only the driver can send a booking request, by pressing Approve on the booking card.");
    expect(system).toContain("Never say that anything was booked, confirmed, approved or paid.");
  });
});

describe("the model's sentence after a car lookup", () => {
  it.each(["Nexon", "Here is your Nexon."])("%j is dropped: the car's name comes only from the data", async (sentence) => {
    const { orchestrator } = setup([calls(call("get_selected_vehicle")), says(sentence)]);
    const r = await orchestrator.run(input({ userText: "What car am I using?" }));
    expect(r.text.startsWith("Your selected car is Nexon")).toBe(true);
    expect(r.meta.guard).toBe("station_name");
  });
});
