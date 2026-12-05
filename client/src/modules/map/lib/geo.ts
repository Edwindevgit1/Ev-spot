import type { LngLatBounds } from "maplibre-gl";
import type { LatLng, MapBounds } from "../types/map.types";

export const toLngLat = ([lat, lng]: LatLng): [number, number] => [lng, lat];

const clamp = (v: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, v));

/** MapLibre bounds can run past ±180 when world copies are visible. Clamp to the real world. */
export function boundsFromMap(b: LngLatBounds): MapBounds {
  const west = b.getWest();
  const east = b.getEast();
  const spansWorld = east - west >= 360;
  return {
    west: spansWorld ? -180 : clamp(west, -180, 180),
    east: spansWorld ? 180 : clamp(east, -180, 180),
    south: clamp(b.getSouth(), -85, 85),
    north: clamp(b.getNorth(), -85, 85),
  };
}

/** Grows a box by `ratio` of its size on every side. */
export function padBounds(b: MapBounds, ratio: number): MapBounds {
  const dx = (b.east - b.west) * ratio;
  const dy = (b.north - b.south) * ratio;
  return {
    west: clamp(b.west - dx, -180, 180),
    east: clamp(b.east + dx, -180, 180),
    south: clamp(b.south - dy, -85, 85),
    north: clamp(b.north + dy, -85, 85),
  };
}

export const containsBounds = (outer: MapBounds, inner: MapBounds) =>
  inner.west >= outer.west && inner.east <= outer.east && inner.south >= outer.south && inner.north <= outer.north;

/** Parses "10.5, 76.2" style input so people can paste coordinates into the search box. */
export function parseCoordinates(text: string): LatLng | null {
  const m = /^\s*(-?\d{1,2}(?:\.\d+)?)\s*[,;\s]\s*(-?\d{1,3}(?:\.\d+)?)\s*$/.exec(text);
  if (!m) return null;
  const lat = Number(m[1]);
  const lng = Number(m[2]);
  return Math.abs(lat) <= 90 && Math.abs(lng) <= 180 ? [lat, lng] : null;
}
