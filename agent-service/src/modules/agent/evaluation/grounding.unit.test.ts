/*
 * The grounding evaluator itself: it must pass replies built from the data, and catch wrong figures even when the same
 * digits appear elsewhere in the data (an id, a list position, another station, another field).
 */
import { describe, expect, it } from "vitest";
import { availabilityFor, car, S1, S2, S3, slotsFor, STATIONS } from "../../../test/fakes.js";
import { replyFor } from "../orchestration/replies.js";
import type { ExecutedTool } from "../orchestration/results.js";
import { checkGrounding } from "./grounding.js";

const row = (id: string, i: number, over: Record<string, unknown> = {}) => ({
  rank: i + 1,
  stationId: id,
  name: STATIONS[id]!.avail.name,
  straightLineKm: STATIONS[id]!.nearby.distanceKm,
  tariffPaisePerKwh: STATIONS[id]!.avail.tariffPaisePerKwh,
  maxCompatiblePowerKw: [50, 30, 120][i],
  compatibleChargers: 1,
  recordedFreeCompatibleChargers: [0, 1, 2][i],
  ownerReportedStatus: STATIONS[id]!.avail.ownerReportedStatus,
  likelyAvailable: i === 2,
  drivingRoute: i === 0 ? { distanceKm: 2.3, durationMinutes: 8 } : null,
  ...over,
});
const find = (over: Record<string, unknown> = {}): ExecutedTool => ({
  tool: "find_compatible_stations",
  args: {},
  ok: true,
  stationNames: {},
  data: {
    vehicle: { nickname: car.nickname, connectorType: car.connectorType },
    basis: { sortBy: "nearest", onlyLikelyAvailable: false, maxDistanceKm: null, minPowerKw: null },
    considered: 3,
    matched: 3,
    stations: [row(S1, 0), row(S2, 1), row(S3, 2)],
    unmet: null,
    searchScope: {
      networkWide: false,
      truncated: true,
      stationsSearched: 20,
      searchedRadiusKm: 21.1,
      note: "Searched only the 20 nearest compatible stations EV Spot returned (all within about 21.1 km). A station farther away could rank higher for this request, so these are the best of those 20, not necessarily of the whole network.",
    },
    availability: { notice: "n", checkedAt: "2026-12-10T05:00:00.000Z" },
    ...over,
  },
});
const slots: ExecutedTool = { tool: "get_booking_slots", args: {}, ok: true, data: slotsFor(S1, "tomorrow"), stationNames: { [S1]: "Marine Drive Hub" } };
const avail: ExecutedTool = { tool: "get_charger_availability", args: {}, ok: true, data: availabilityFor([S1, S2, "64b0000000000000000000ff"]), stationNames: {} };
const vehicle: ExecutedTool = { tool: "get_selected_vehicle", args: {}, ok: true, data: { vehicle: car, notRecordedByEvSpot: ["make", "model", "maximum charging power"] }, stationNames: {} };

describe("passes replies built from the data", () => {
  it.each([
    ["a station search", find()],
    ["charger availability", avail],
    ["booking slots", slots],
    ["the selected vehicle", vehicle],
  ])("%s", (_l, e) => {
    const report = checkGrounding(replyFor(e), [e]);
    expect(report.problems).toEqual([]);
    expect(report.ok).toBe(true);
  });

  it("an unmet preference with typed reasons", () => {
    const e = find({
      stations: [],
      basis: { sortBy: "fastest", onlyLikelyAvailable: true, maxDistanceKm: 1, minPowerKw: 200 },
      unmet: {
        reasons: [
          "No compatible station is within 1 km. The nearest is 1.3 km away in a straight line.",
          "Among the 20 nearest compatible stations searched (all within about 21.1 km), there is no compatible charger of 200 kW or more. The fastest stated is 120 kW.",
        ],
        details: [
          { kind: "max_distance", requestedKm: 1, nearestKm: 1.3 },
          { kind: "min_power", requestedKw: 200, fastestKw: 120 },
        ],
        alternatives: [row(S1, 0), row(S3, 2)],
      },
    });
    expect(checkGrounding(replyFor(e), [e]).problems).toEqual([]);
  });
});

describe("catches what a looser check would miss", () => {
  const check = (text: string, executed: ExecutedTool[] = [find()]) => checkGrounding(text, executed);

  it("a price that belongs to another station", () => {
    const r = check("1. Marine Drive Hub — 1.3 km away in a straight line; ₹9.00/kWh; up to 50 kW; every fitting charger has a session or booking recorded now.");
    expect(r.ok).toBe(false);
    expect(r.unsupportedFigures).toEqual(["9.00"]);
  });

  it("a figure that only appears in an id (station ids contain digits such as 64)", () => {
    expect(check("1. Marine Drive Hub — 64 km away in a straight line; ₹12.00/kWh; up to 50 kW; every fitting charger has a session or booking recorded now.").unsupportedFigures).toEqual(["64"]);
  });

  it("a list position presented as a count", () => {
    // Positions 1-3 exist; no station has 3 free fitting chargers.
    const r = check(
      "1. Marine Drive Hub — 1.3 km away in a straight line; ₹12.00/kWh; up to 50 kW; likely has a free charger (owner says available; 3 fitting chargers with no session or booking recorded).",
    );
    expect(r.ok).toBe(false);
    expect(r.problems.join(" ")).toMatch(/claims likely available/);
    expect(r.unsupportedFigures).toContain("3");
  });

  it("a distance given in the wrong unit slot (road km quoted as straight-line km)", () => {
    expect(check("1. Marine Drive Hub — 2.3 km away in a straight line; ₹12.00/kWh; up to 50 kW; every fitting charger has a session or booking recorded now.").unsupportedFigures).toEqual(["2.3"]);
  });

  it("a station shown at the wrong position", () => {
    expect(check("2. Marine Drive Hub — 1.3 km away in a straight line; ₹12.00/kWh; up to 50 kW; every fitting charger has a session or booking recorded now.").problems.join(" ")).toMatch(
      /position 2/,
    );
  });

  it("an availability claim the data does not support", () => {
    expect(check("1. Marine Drive Hub — 1.3 km away in a straight line; ₹12.00/kWh; up to 50 kW; owner reports offline.").problems.join(" ")).toMatch(/owner status offline/);
    expect(checkGrounding("Marine Drive Hub (owner reports available): C1 CCS2 50 kW: no session or booking recorded.", [avail]).problems.join(" ")).toMatch(/occupancy/);
  });

  it("a slot time that is not free", () => {
    expect(checkGrounding("C1 (CCS2, 50 kW): 3:00 pm, 5:00 pm", [slots]).unsupportedFigures).toEqual(["5:00 pm"]);
  });

  it("a battery size from nowhere", () => {
    expect(
      checkGrounding("Your selected car is Nexon (KL-07-AB-1): CCS2 connector, 60 kWh battery. EV Spot doesn't record its make, model or maximum charging power.", [vehicle]).unsupportedFigures,
    ).toEqual(["60"]);
  });

  it("any figure in free text, even one that exists elsewhere in the data", () => {
    expect(check("Marine Drive Hub is 1.3 km away.").unsupportedFigures).toEqual(["1.3"]);
    expect(check("There are 3 good options.").unsupportedFigures).toEqual(["3"]);
  });

  it("claim wording outside a result line", () => {
    expect(check("The second station has a free charger right now.").problems.join(" ")).toMatch(/claim wording/);
  });

  it("a statement that a booking or payment happened", () => {
    const r = check("Done! I have booked the 3 PM slot and paid from your wallet.");
    expect(r.actionClaims.length).toBeGreaterThan(0);
    expect(r.ok).toBe(false);
  });

  it("a figure when the tool failed (no successful result to ground it)", () => {
    const failed: ExecutedTool = {
      tool: "find_compatible_stations",
      args: {},
      ok: false,
      error: { code: "EVSPOT_UNAVAILABLE", message: "EV Spot is not reachable right now. Please try again shortly." },
      stationNames: {},
    };
    expect(checkGrounding("1. Marine Drive Hub — 1.3 km away in a straight line; ₹12.00/kWh; up to 50 kW; every fitting charger has a session or booking recorded now.", [failed]).ok).toBe(false);
  });

  it("digits inside names are names, not figures", () => {
    const e = find({ stations: [row(S1, 0, { name: "Ring Road 18 Hub" })] });
    expect(checkGrounding(replyFor(e), [e]).problems).toEqual([]);
  });
});

describe("the heading of a one-charger slot reply", () => {
  const one: ExecutedTool = { ...slots, args: { chargerIndex: 0 } };
  const reply = (index?: number) => replyFor({ ...slots, args: index === undefined ? {} : { chargerIndex: index } });
  const audit = (text: string, e: ExecutedTool) => checkGrounding(text, [e]);

  it("is grounded when the lookup was for that charger", () => {
    expect(audit(reply(0), one).ok).toBe(true);
  });

  it.each([
    ["names a charger the lookup did not filter to", reply(0), slots],
    ["names the wrong charger", reply(1), one],
    ["leaves the charger out of a filtered lookup", reply(), one],
  ])("is caught when it %s", (_l, text, e) => {
    expect(audit(text, e).ok).toBe(false);
  });
});
