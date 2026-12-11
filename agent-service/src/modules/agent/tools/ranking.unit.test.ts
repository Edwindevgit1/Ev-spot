import { describe, expect, it } from "vitest";
import { type Candidate, isLikelyAvailable, rankStations } from "./ranking.js";

const station = (id: string, km: number, tariff: number, power: number | undefined, free = 1, status: Candidate["ownerReportedStatus"] = "available"): Candidate => ({
  stationId: id,
  name: `Station ${id}`,
  address: "Kochi",
  latitude: 9.9,
  longitude: 76.2,
  straightLineKm: km,
  tariffPaisePerKwh: tariff,
  ...(power !== undefined ? { maxCompatiblePowerKw: power } : {}),
  compatibleChargers: 2,
  recordedFreeCompatibleChargers: free,
  ownerReportedStatus: status,
});

const A = station("a", 1.2, 1800, 30);
const B = station("b", 3.5, 1100, 60, 0); // nothing recorded free
const C = station("c", 2.0, 1400, undefined, 2, "busy");
const D = station("d", 6.0, 1100, 150);
const ALL = [D, C, B, A];
const ids = (r: { stations: { stationId: string }[] }) => r.stations.map((s) => s.stationId);
const prefs = { onlyLikelyAvailable: false, limit: 5 };

describe("rankStations", () => {
  it("nearest: by straight-line distance from the server", () => {
    expect(ids(rankStations(ALL, { ...prefs, sortBy: "nearest" }))).toEqual(["a", "c", "b", "d"]);
  });

  it("cheapest: by tariff, ties broken by distance", () => {
    expect(ids(rankStations(ALL, { ...prefs, sortBy: "cheapest" }))).toEqual(["b", "d", "c", "a"]);
  });

  it("fastest: by stated power, stations without a stated power last", () => {
    expect(ids(rankStations(ALL, { ...prefs, sortBy: "fastest" }))).toEqual(["d", "b", "a", "c"]);
  });

  it("is deterministic: input order and exact ties do not change the result", () => {
    const x = station("x", 2, 1000, 50);
    const y = station("y", 2, 1000, 50);
    expect(ids(rankStations([y, x], { ...prefs, sortBy: "nearest" }))).toEqual(["x", "y"]);
    expect(ids(rankStations([...ALL].reverse(), { ...prefs, sortBy: "cheapest" }))).toEqual(ids(rankStations(ALL, { ...prefs, sortBy: "cheapest" })));
  });

  it("numbers the results and cuts at the limit", () => {
    const r = rankStations(ALL, { ...prefs, sortBy: "nearest", limit: 2 });
    expect(r.stations.map((s) => [s.stationId, s.rank])).toEqual([
      ["a", 1],
      ["c", 2],
    ]);
    expect([r.considered, r.matched]).toEqual([4, 4]);
  });

  it("likely available = owner says available AND a fitting charger is recorded free", () => {
    expect([A, B, C, D].map(isLikelyAvailable)).toEqual([true, false, false, true]);
    const r = rankStations(ALL, { ...prefs, sortBy: "nearest", onlyLikelyAvailable: true });
    expect(ids(r)).toEqual(["a", "d"]);
    expect(r.stations.every((s) => s.likelyAvailable)).toBe(true);
  });

  it("cheapest likely available differs from cheapest", () => {
    expect(ids(rankStations(ALL, { ...prefs, sortBy: "cheapest", onlyLikelyAvailable: true }))[0]).toBe("d");
  });

  it("filters by distance and by minimum power", () => {
    expect(ids(rankStations(ALL, { ...prefs, sortBy: "nearest", maxDistanceKm: 3 }))).toEqual(["a", "c"]);
    expect(ids(rankStations(ALL, { ...prefs, sortBy: "nearest", minPowerKw: 60 }))).toEqual(["b", "d"]);
  });

  it("when nothing meets a preference, says why with real numbers and offers the closest alternatives", () => {
    const r = rankStations(ALL, { ...prefs, sortBy: "nearest", maxDistanceKm: 1, limit: 2 });
    expect(r.stations).toEqual([]);
    expect(r.unmet!.reasons).toEqual(["No compatible station is within 1 km. The nearest is 1.2 km away in a straight line."]);
    expect(r.unmet!.alternatives.map((s) => s.stationId)).toEqual(["a", "c"]);
  });

  it("explains each preference nobody meets", () => {
    const r = rankStations([B, C], { ...prefs, sortBy: "fastest", minPowerKw: 100, onlyLikelyAvailable: true });
    expect(r.unmet!.reasons).toEqual([
      "There is no compatible charger of 100 kW or more. The fastest stated is 60 kW.",
      'No compatible station is likely available right now: none has both the owner\'s status "available" and a fitting charger with no session or booking recorded in EV Spot.',
    ]);
    expect(r.unmet!.alternatives.map((s) => s.stationId)).toEqual(["b", "c"]);
  });

  it("says when each preference is met somewhere but never all together", () => {
    const r = rankStations(ALL, { ...prefs, sortBy: "nearest", maxDistanceKm: 2, minPowerKw: 100 });
    expect(r.unmet!.reasons).toEqual(["Some compatible stations meet each of these preferences, but none meets all of them together."]);
  });

  it("with no stated power anywhere, says so instead of inventing one", () => {
    const r = rankStations([C], { ...prefs, sortBy: "nearest", minPowerKw: 50 });
    expect(r.unmet!.reasons[0]).toBe("No compatible station states its charger power, so none can be shown as 50 kW or more.");
  });

  it("when only the nearest stations were searched, says so in every reason that could be false of the whole network", () => {
    const scope = { truncated: true, searched: 20, radiusKm: 6 };
    const r = rankStations([B, C], { ...prefs, sortBy: "fastest", minPowerKw: 100, onlyLikelyAvailable: true }, scope);
    expect(r.unmet!.reasons).toEqual([
      "Among the 20 nearest compatible stations searched (all within about 6 km), there is no compatible charger of 100 kW or more. The fastest stated is 60 kW.",
      'Among the 20 nearest compatible stations searched (all within about 6 km), no compatible station is likely available right now: none has both the owner\'s status "available" and a fitting charger with no session or booking recorded in EV Spot.',
    ]);
    // The distance reason holds for the whole network either way: the searched stations are the nearest ones.
    expect(rankStations(ALL, { ...prefs, sortBy: "nearest", maxDistanceKm: 1 }, scope).unmet!.reasons).toEqual([
      "No compatible station is within 1 km. The nearest is 1.2 km away in a straight line.",
    ]);
  });

  it("no candidates: an empty answer, not an error", () => {
    expect(rankStations([], { ...prefs, sortBy: "nearest" })).toEqual({ sortBy: "nearest", considered: 0, matched: 0, stations: [], unmet: null });
  });
});
