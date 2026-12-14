import type { LatLng, Station } from "../types/map.types";

/** How many chargers the list shows. */
export const NEAREST_LIMIT = 5;

export interface NearestCharger {
  station: Station;
  /** Straight-line distance from the driver, in metres. */
  meters: number;
}

/** The closest chargers to a point, nearest first. Straight-line, so it needs no routing service. */
export function nearestChargers(stations: Station[], from: LatLng, distance: (a: LatLng, b: LatLng) => number): NearestCharger[] {
  return stations
    .map((station) => ({ station, meters: distance(from, station.position) }))
    .sort((a, b) => a.meters - b.meters)
    .slice(0, NEAREST_LIMIT);
}
