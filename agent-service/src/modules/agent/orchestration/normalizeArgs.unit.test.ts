import { describe, expect, it } from "vitest";
import { modelToolByName } from "./catalog.js";
import { normalizeArgs } from "./normalizeArgs.js";

const spec = (tool: string) => modelToolByName(tool)!.normalization;
const fix = (tool: string, raw: unknown) => normalizeArgs(raw, spec(tool));
const valid = (tool: string, args: unknown) => modelToolByName(tool)!.schema.safeParse(args).success;

describe("normalizeArgs: mistakes llama3.2 actually made with these tools (Phase 4 probe)", () => {
  it("removes 0 from optional filters, where 0 can only mean 'no limit', and says so", () => {
    const r = fix("find_compatible_stations", { minPowerKw: 0, onlyLikelyAvailable: false, sortBy: "nearest", limit: 1, maxDistanceKm: 0 });
    expect(r).toEqual({
      ok: true,
      args: { onlyLikelyAvailable: false, sortBy: "nearest", limit: 1 },
      applied: ["maxDistanceKm: 0 removed (means no limit)", "minPowerKw: 0 removed (means no limit)"],
    });
    expect(valid("find_compatible_stations", r.ok && r.args)).toBe(true);
  });

  it("parses a list sent as text", () => {
    const r = fix("get_charger_availability", { stations: "['1', '2']" });
    expect(r.ok && r.args).toEqual({ stations: [1, 2] });
    expect(valid("get_charger_availability", r.ok && r.args)).toBe(true);
    expect(fix("compare_stations", { stations: "[1, 3]" })).toMatchObject({ ok: true, args: { stations: [1, 3] } });
  });

  it("leaves a placeholder alone, so validation fails and the model is told", () => {
    const r = fix("get_booking_slots", { chargerIndex: 1, stationId: "[insert stationId here]", date: "today" });
    expect(r.ok).toBe(true);
    expect(valid("get_booking_slots", r.ok && r.args)).toBe(false);
  });
});

describe("normalizeArgs: other clear formatting mistakes", () => {
  it.each([
    ["number as text", "find_compatible_stations", { maxDistanceKm: "10" }, { maxDistanceKm: 10 }],
    ["boolean as text", "find_compatible_stations", { onlyLikelyAvailable: "true" }, { onlyLikelyAvailable: true }],
    ["null and empty optional values", "find_compatible_stations", { sortBy: "", minPowerKw: null }, {}],
    ["a reference as text", "get_booking_slots", { station: "2", date: "today" }, { station: 2, date: "today" }],
    ["'Selected' in another case", "get_booking_slots", { station: "Selected", date: "Tomorrow" }, { station: "selected", date: "tomorrow" }],
    ["one reference where a list is expected", "get_charger_availability", { stations: 2 }, { stations: [2] }],
    ["one reference as text where a list is expected", "get_charger_availability", { stations: "selected" }, { stations: ["selected"] }],
    ["arguments as JSON text", "find_compatible_stations", '{"sortBy":"cheapest"}', { sortBy: "cheapest" }],
  ])("fixes %s", (_l, tool, raw, expected) => {
    const r = fix(tool, raw);
    expect(r.ok && r.args).toEqual(expected);
    expect(r.ok && r.applied.length).toBeGreaterThan(0);
    expect(valid(tool, r.ok && r.args)).toBe(true);
  });

  it("does nothing to arguments that are already right", () => {
    expect(fix("find_compatible_stations", { sortBy: "cheapest", maxDistanceKm: 10 })).toEqual({ ok: true, args: { sortBy: "cheapest", maxDistanceKm: 10 }, applied: [] });
  });
});

describe("normalizeArgs: never guesses at meaning", () => {
  it.each([
    ["a word for a position", "get_booking_slots", { station: "second", date: "today" }],
    ["a station name", "get_booking_slots", { station: "Marine Drive Hub", date: "today" }],
    ["a station id", "get_charger_availability", { stations: ["64b0000000000000000000d1"] }],
    ["charger 0 (could mean 'any' or 'the first')", "get_booking_slots", { station: 1, date: "today", charger: 0 }],
    ["a vague date", "get_booking_slots", { station: 1, date: "next friday" }],
    ["a negative distance", "find_compatible_stations", { maxDistanceKm: -5 }],
    ["an unknown field", "find_compatible_stations", { userId: "64b000000000000000000001" }],
    ["an unknown sort", "find_compatible_stations", { sortBy: "best" }],
  ])("leaves %s to fail validation", (_l, tool, raw) => {
    const r = fix(tool, raw);
    expect(r.ok).toBe(true);
    expect(valid(tool, r.ok && r.args)).toBe(false);
  });

  it("refuses arguments that are not an object", () => {
    expect(fix("find_compatible_stations", "not json")).toEqual({ ok: false, message: "The arguments are not valid JSON." });
    expect(fix("find_compatible_stations", [1, 2]).ok).toBe(false);
  });
});
