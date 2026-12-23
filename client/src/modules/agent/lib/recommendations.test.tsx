import { act, renderHook } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { Station } from "../../../lib/map/map.types";
import type { CurrentResults } from "../hooks/agentReducer";
import { turn } from "../test/data";
import type { StationsCard } from "../types";
import { boundsOfPositions, recommendationsFromCard, useActiveRecommendations, withRecommendations } from "./recommendations";

const card = (name = "turn-stations"): StationsCard => structuredClone(turn("000000000000000000000001", 1, name).assistantMessage.cards.find((c) => c.type === "stations") as StationsCard);
const results = (c: StationsCard, expiresAt: string | null, messageId = "m1"): CurrentResults => ({ messageId, card: c, expiresAt });

describe("recommendationsFromCard: agent rows to map stations", () => {
  it("maps each row with its own id, code, name, position, status, address and price, and nothing more", () => {
    const { items, unmapped } = recommendationsFromCard(card());
    expect(unmapped).toEqual([]);
    expect(items.map((r) => [r.position, r.station.id, r.station.name])).toEqual([
      [1, "64b0000000000000000000d1", "Marine Drive Hub"],
      [2, "64b0000000000000000000d2", "Kaloor Budget"],
      [3, "64b0000000000000000000d3", "Fort Kochi Fast"],
    ]);
    expect(items[0]!.station).toEqual({
      id: "64b0000000000000000000d1",
      code: "EVS-d1",
      name: "Marine Drive Hub",
      position: [9.913, 76.2], // [lat, lng]: the map's own order
      status: "available", // the owner's status, as sent
      address: "Kochi",
      connectors: undefined, // not supplied by a card, so not invented
      tariffPaisePerKwh: 1200,
    });
  });
  it("carries the owner's status through unchanged (busy stays busy)", () => {
    expect(recommendationsFromCard(card()).items[1]!.station.status).toBe("busy");
  });
  it("copes with missing optional fields: no code, no address", () => {
    const c = card();
    delete (c.stations[0] as { stationCode?: string }).stationCode;
    c.stations[0]!.address = "";
    const s = recommendationsFromCard(c).items[0]!.station;
    expect(s.code).toBeUndefined();
    expect(s.address).toBeUndefined();
    expect(s.name).toBe("Marine Drive Hub");
  });
  it.each([
    ["latitude NaN", { latitude: NaN }],
    ["latitude Infinity", { latitude: Infinity }],
    ["latitude above 90", { latitude: 90.5 }],
    ["latitude below -90", { latitude: -91 }],
    ["longitude above 180", { longitude: 181 }],
    ["longitude -Infinity", { longitude: -Infinity }],
    ["empty station id", { stationId: "" }],
    ["empty name", { name: "" }],
  ])("a row with %s has no marker, and stays in the unmapped list for the chat card", (_l, over) => {
    const c = card();
    Object.assign(c.stations[1]!, over);
    const { items, unmapped } = recommendationsFromCard(c);
    expect(items.map((r) => r.position)).toEqual([1, 3]);
    expect(unmapped).toHaveLength(1);
    expect(unmapped[0]!.position).toBe(2);
  });
  it("accepts the edges of the valid range", () => {
    const c = card();
    Object.assign(c.stations[0]!, { latitude: -90, longitude: 180 });
    Object.assign(c.stations[1]!, { latitude: 90, longitude: -180 });
    expect(recommendationsFromCard(c).items).toHaveLength(3);
  });
  it("a repeated station id gets one marker (the first)", () => {
    const c = card();
    c.stations[2] = { ...c.stations[2]!, stationId: c.stations[0]!.stationId };
    const { items } = recommendationsFromCard(c);
    expect(items.map((r) => r.station.id)).toEqual(["64b0000000000000000000d1", "64b0000000000000000000d2"]);
  });
  it("an empty list gives nothing", () => {
    expect(recommendationsFromCard({ ...card(), stations: [] })).toEqual({ items: [], unmapped: [] });
  });
});

describe("withRecommendations: merging into the map's own stations", () => {
  const loaded = (id: string, name: string): Station => ({ id, name, position: [1, 1], status: "available", connectors: [{ type: "CCS2", powerKw: 50 }] });
  const items = recommendationsFromCard(card()).items;
  it("adds suggested stations the map has not loaded, once each", () => {
    const out = withRecommendations([loaded("x", "Other")], items);
    expect(out.map((s) => s.id)).toEqual(["x", ...items.map((r) => r.station.id)]);
  });
  it("never duplicates a station the map already has, and keeps the loaded copy (it has connectors)", () => {
    const own = loaded("64b0000000000000000000d1", "Marine Drive Hub (loaded)");
    const out = withRecommendations([own], items);
    expect(out.filter((s) => s.id === own.id)).toEqual([own]);
    expect(out).toHaveLength(3);
  });
  it("returns the same list when there is nothing to add, so the map is not redrawn", () => {
    const base = [loaded("x", "Other")];
    expect(withRecommendations(base, [])).toBe(base);
    expect(
      withRecommendations(
        items.map((r) => r.station),
        items,
      ),
    ).toHaveLength(3);
  });
});

describe("boundsOfPositions", () => {
  it("is a box around the points, in the map's [lat, lng] order", () => {
    expect(
      boundsOfPositions([
        [9.9, 76.2],
        [10.1, 76.4],
      ]),
    ).toEqual({ west: 76.2, east: 76.4, south: 9.9, north: 10.1 });
  });
  it("is null for none, one, or identical points (the map then centres instead)", () => {
    expect(boundsOfPositions([])).toBeNull();
    expect(boundsOfPositions([[9.9, 76.2]])).toBeNull();
    expect(
      boundsOfPositions([
        [9.9, 76.2],
        [9.9, 76.2],
      ]),
    ).toBeNull();
  });
});

describe("useActiveRecommendations: what is current", () => {
  const T0 = Date.UTC(2026, 11, 10, 6, 0, 0);
  beforeEach(() => vi.useFakeTimers({ now: T0 }));
  afterEach(() => vi.useRealTimers());
  const future = new Date(T0 + 60_000).toISOString();
  const past = new Date(T0 - 1).toISOString();

  it("no list: nothing on the map", () => {
    const { result } = renderHook(() => useActiveRecommendations(null));
    expect(result.current.items).toEqual([]);
    expect(result.current.positions.size).toBe(0);
  });
  it("a current list: its stations, numbered, by id", () => {
    const { result } = renderHook(() => useActiveRecommendations(results(card(), future)));
    expect([...result.current.positions]).toEqual([
      ["64b0000000000000000000d1", 1],
      ["64b0000000000000000000d2", 2],
      ["64b0000000000000000000d3", 3],
    ]);
    expect(result.current.byId.get("64b0000000000000000000d2")!.station.name).toBe("Kaloor Budget");
  });
  it("a list already past the server's expiry is not active", () => {
    const { result } = renderHook(() => useActiveRecommendations(results(card(), past)));
    expect(result.current.items).toEqual([]);
  });
  it("a null expiry is never expired", () => {
    const { result } = renderHook(() => useActiveRecommendations(results(card(), null)));
    act(() => void vi.advanceTimersByTime(48 * 3600_000));
    expect(result.current.items).toHaveLength(3);
  });
  it("the list leaves the map at the server's expiry time, using only the server's time", () => {
    const { result } = renderHook(() => useActiveRecommendations(results(card(), new Date(T0 + 5000).toISOString())));
    expect(result.current.items).toHaveLength(3);
    act(() => void vi.advanceTimersByTime(4999));
    expect(result.current.items).toHaveLength(3);
    act(() => void vi.advanceTimersByTime(2));
    expect(result.current.items).toEqual([]);
  });
  it("a newer list replaces the older one, and is judged on its own expiry (not the old one's)", () => {
    const older = results(card(), past, "m1");
    const newer = results(card("turn-stations-cheapest"), future, "m2");
    const { result, rerender } = renderHook(({ r }) => useActiveRecommendations(r), { initialProps: { r: older as CurrentResults | null } });
    expect(result.current.items).toEqual([]); // the old one had expired
    rerender({ r: newer });
    expect(result.current.items.map((r) => r.station.id)).toEqual(recommendationsFromCard(newer.card).items.map((r) => r.station.id));
    expect(result.current.items.length).toBeGreaterThan(0);
    rerender({ r: null }); // the newest list is empty: nothing comes back
    expect(result.current.items).toEqual([]);
  });
  it("keeps the same object while the list is unchanged, so the map is not redrawn", () => {
    const r = results(card(), future);
    const { result, rerender } = renderHook(() => useActiveRecommendations(r));
    const first = result.current;
    rerender();
    expect(result.current).toBe(first);
  });
});
