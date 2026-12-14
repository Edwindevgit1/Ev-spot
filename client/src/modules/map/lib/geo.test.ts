import type { LngLatBounds } from "maplibre-gl";
import { describe, expect, it } from "vitest";
import { boundsFromMap, containsBounds, isCurrentLocationQuery, padBounds, parseCoordinates, toLngLat } from "./geo";

/** Just enough of MapLibre's bounds object for boundsFromMap. */
const mapBounds = (west: number, south: number, east: number, north: number) => ({ getWest: () => west, getSouth: () => south, getEast: () => east, getNorth: () => north }) as LngLatBounds;

describe("parseCoordinates: pasting a location into the map search", () => {
  it.each([
    ["10.5, 76.2", [10.5, 76.2]],
    ["9.9312,76.2673", [9.9312, 76.2673]],
    ["  -33.86 151.21 ", [-33.86, 151.21]],
    ["10.5;76.2", [10.5, 76.2]],
  ])("reads %j", (text, expected) => {
    expect(parseCoordinates(text)).toEqual(expected);
  });

  it.each(["Kochi", "91, 76", "10, 181", "10.5", "10.5, 76.2, 3", ""])("ignores %j, so it is searched as a place name", (text) => {
    expect(parseCoordinates(text)).toBeNull();
  });
});

describe("map bounds", () => {
  it("converts [lat, lng] to MapLibre's [lng, lat]", () => {
    expect(toLngLat([9.93, 76.26])).toEqual([76.26, 9.93]);
  });

  it("clamps bounds that run past the edge of the world", () => {
    expect(boundsFromMap(mapBounds(-200, -89, 30, 89))).toEqual({ west: -180, south: -85, east: 30, north: 85 });
  });

  it("uses the whole world when several world copies are visible", () => {
    expect(boundsFromMap(mapBounds(-300, 0, 120, 10))).toMatchObject({ west: -180, east: 180 });
  });

  it("pads a box on every side, without leaving the world", () => {
    expect(padBounds({ west: 76, south: 9, east: 77, north: 10 }, 0.5)).toEqual({ west: 75.5, south: 8.5, east: 77.5, north: 10.5 });
    expect(padBounds({ west: 170, south: 80, east: 179, north: 84 }, 1)).toEqual({ west: 161, south: 76, east: 180, north: 85 });
  });

  it("knows when one box holds another, so stations are only refetched when the view leaves the loaded area", () => {
    const loaded = { west: 75, south: 8, east: 78, north: 11 };
    expect(containsBounds(loaded, { west: 76, south: 9, east: 77, north: 10 })).toBe(true);
    expect(containsBounds(loaded, loaded)).toBe(true);
    expect(containsBounds(loaded, { west: 74, south: 9, east: 77, north: 10 })).toBe(false);
  });
});

describe("isCurrentLocationQuery", () => {
  it("matches the typed start of current location or my location", () => {
    expect(isCurrentLocationQuery("cu")).toBe(true);
    expect(isCurrentLocationQuery("Current Location")).toBe(true);
    expect(isCurrentLocationQuery("  my loc ")).toBe(true);
    expect(isCurrentLocationQuery("current   location")).toBe(true);
    expect(isCurrentLocationQuery("location")).toBe(true);
    expect(isCurrentLocationQuery("ocat")).toBe(true);
  });

  it("ignores single letters and ordinary place names", () => {
    expect(isCurrentLocationQuery("c")).toBe(false);
    expect(isCurrentLocationQuery("")).toBe(false);
    expect(isCurrentLocationQuery("Kochi")).toBe(false);
    expect(isCurrentLocationQuery("current location of the moon")).toBe(false);
  });
});
