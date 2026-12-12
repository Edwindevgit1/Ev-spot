import { describe, expect, it, vi } from "vitest";
import { call, calls, CAR_ID, driverSession, fakeEvSpotApi, S1, S2, says, ScriptedLlm } from "../../../test/fakes.js";
import { createDriverTools } from "../tools/index.js";
import { detectListReferences, namedCharger } from "./intent.js";
import { Orchestrator } from "./orchestrator.js";

const logger = { info: vi.fn(), warn: vi.fn(), error: vi.fn() };

/** One turn in which the model asks for the second station's slots, with the charger it chose. */
async function turn(userText: string, modelArgs: Record<string, unknown>) {
  const { api, mocks } = fakeEvSpotApi();
  const llm = new ScriptedLlm([calls(call("get_booking_slots", { station: 2, date: "today", ...modelArgs })), says("Here you go.")]);
  const orchestrator = new Orchestrator(llm, createDriverTools(api, logger), { maxIterations: 3, maxToolCalls: 4, llmTimeoutMs: 30_000 }, logger);
  const r = await orchestrator.run({
    driver: driverSession(),
    requestId: "r",
    userText,
    context: { selectedCarId: CAR_ID },
    state: {
      lastResults: [
        { position: 1, stationId: S1, name: "Marine Drive Hub" },
        { position: 2, stationId: S2, name: "Kaloor Budget" },
      ],
      lastResultsAt: new Date(),
    },
    history: [],
    deadline: Date.now() + 60_000,
  });
  return { r, sent: mocks.bookingSlots.mock.calls[0]![1] as { chargerIndex?: number } };
}

describe("the charger filter on slots", () => {
  it.each(["And the second one?", "What slots are free today at the second one?"])("%j names no charger, so the model's own choice is dropped", async (text) => {
    const { r, sent } = await turn(text, { charger: "1" });
    expect(sent).not.toHaveProperty("chargerIndex");
    expect(r.text).not.toContain("only");
    expect(r.toolRecords[0]!.normalizations).toContain("charger: 1 removed (not asked for)");
  });

  it.each([
    ["Slots on C2 at the second one today?", { charger: 2 }],
    ["Slots on charger 2 at the second one today?", {}],
    ["Free slots on the second charger at the second one today?", { charger: 1 }],
  ])("%j filters to the charger named, whatever the model sent, and the reply says so", async (text, modelArgs) => {
    const { r, sent } = await turn(text, modelArgs);
    expect(sent.chargerIndex).toBe(1);
    expect(r.text).toContain("charger C2 only");
  });

  it("reads one named charger, and none when there are two or the number is a power", () => {
    expect([namedCharger("charger number 3"), namedCharger("C1 or C2?"), namedCharger("a charger 50 kW or more"), namedCharger("station 2")]).toEqual([3, undefined, undefined, undefined]);
  });

  it("a charger's number is never read as a station's", () => {
    expect(detectListReferences("is charger number 2 free at the first one?")).toEqual({ kind: "refs", positions: [1], selected: false });
  });
});
