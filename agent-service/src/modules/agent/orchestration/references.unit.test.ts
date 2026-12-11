import { describe, expect, it } from "vitest";
import { type RefState, RESULTS_MAX_AGE_MS, resolveStationRefs } from "./references.js";

const NOW = new Date("2026-12-10T06:00:00.000Z");
const state = (over: Partial<RefState> = {}): RefState => ({
  lastResults: [
    { position: 1, stationId: "a".repeat(24), name: "Marine Drive Hub" },
    { position: 2, stationId: "b".repeat(24), name: "Kaloor Budget" },
  ],
  lastResultsAt: new Date(NOW.getTime() - 5 * 60_000),
  ...over,
});

describe("resolveStationRefs: only against this conversation's state", () => {
  it("resolves positions in the latest list, and the map-selected station", () => {
    const r = resolveStationRefs([2, "selected"], state({ selectedStation: { stationId: "c".repeat(24), name: "Fort Kochi Fast" } }), NOW);
    expect(r).toEqual({
      ok: true,
      stations: [
        { stationId: "b".repeat(24), name: "Kaloor Budget" },
        { stationId: "c".repeat(24), name: "Fort Kochi Fast" },
      ],
    });
  });

  it.each([
    ["no list shown yet", [1], { lastResults: [], lastResultsAt: undefined }, "NO_RESULTS"],
    ["a position past the end", [3], {}, "OUT_OF_RANGE"],
    ["an outdated list", [1], { lastResultsAt: new Date(NOW.getTime() - RESULTS_MAX_AGE_MS - 1) }, "STALE_RESULTS"],
    ["no station selected", ["selected"], {}, "NO_SELECTION"],
  ] as const)("asks the driver when there is %s", (_l, refs, over, code) => {
    const r = resolveStationRefs([...refs], state(over as Partial<RefState>), NOW);
    expect(r).toMatchObject({ ok: false, clarification: { code } });
  });

  it("asks when two references are the same station but two are needed", () => {
    const r = resolveStationRefs([1, "selected"], state({ selectedStation: { stationId: "a".repeat(24), name: "Marine Drive Hub" } }), NOW, 2);
    expect(r).toMatchObject({ ok: false, clarification: { code: "SAME_STATION" } });
  });

  it("says how many stations were shown when the number is out of range", () => {
    const r = resolveStationRefs([5], state(), NOW);
    expect(r.ok === false && r.clarification.message).toBe("I only showed 2 stations. Which one do you mean (1–2)?");
  });
});
