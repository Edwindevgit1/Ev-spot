import type { LatLng, Station } from "../../../lib/map/map.types";

/** How many chargers the list shows. */
export const NEAREST_LIMIT = 5;

/** Chargers farther than this (straight line) are left out of the list. */
export const NEAREST_RADIUS_METERS = 150_000;

export interface NearestCharger {
  station: Station;
  /** Straight-line distance from the driver, in metres. */
  meters: number;
}

/**
 * The closest chargers to a point, nearest first, within `maxMeters`. Straight-line, so it needs no routing service.
 */
export function nearestChargers(stations: Station[], from: LatLng, distance: (a: LatLng, b: LatLng) => number, maxMeters: number = NEAREST_RADIUS_METERS): NearestCharger[] {
  return stations
    .map((station) => ({ station, meters: distance(from, station.position) }))
    .filter(({ meters }) => meters <= maxMeters)
    .sort((a, b) => a.meters - b.meters)
    .slice(0, NEAREST_LIMIT);
}
