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

export const containsBounds = (outer: MapBounds, inner: MapBounds) => inner.west >= outer.west && inner.east <= outer.east && inner.south >= outer.south && inner.north <= outer.north;

/** The search result id that means "the driver's current location" (no fixed start point). */
export const CURRENT_LOCATION_ID = "current-location";

/** Straight-line distance in metres between two [lat, lng] points (haversine). */
export function distanceMeters(a: LatLng, b: LatLng): number {
  const R = 6_371_000;
  const toRad = (d: number) => (d * Math.PI) / 180;
  const dLat = toRad(b[0] - a[0]);
  const dLng = toRad(b[1] - a[1]);
  const h = Math.sin(dLat / 2) ** 2 + Math.cos(toRad(a[0])) * Math.cos(toRad(b[0])) * Math.sin(dLng / 2) ** 2;
  return 2 * R * Math.asin(Math.sqrt(h));
}

/** "850 m" or "2.3 km". */
export const formatDistance = (m: number) => (m < 1000 ? `${Math.round(m)} m` : `${(m / 1000).toFixed(1)} km`);

/** "25 min" or "1 h 5 min". */
export function formatDuration(seconds: number): string {
  const m = Math.max(1, Math.round(seconds / 60));
  return m < 60 ? `${m} min` : `${Math.floor(m / 60)} h ${m % 60} min`;
}

const CURRENT_LOCATION_PHRASES = ["current location", "my location", "location"];

/**
 * Whether the typed search text asks for the driver's own position: any part of "current location", "my location" or
 * "location" (e.g. "cu", "my loc", "location"). Two letters are needed so a single letter does not offer it.
 */
export function isCurrentLocationQuery(text: string): boolean {
  const q = text.trim().toLowerCase().replace(/\s+/g, " ");
  return q.length >= 2 && CURRENT_LOCATION_PHRASES.some((phrase) => phrase.includes(q));
}

/** Parses "10.5, 76.2" style input so people can paste coordinates into the search box. */
export function parseCoordinates(text: string): LatLng | null {
  const m = /^\s*(-?\d{1,2}(?:\.\d+)?)\s*[,;\s]\s*(-?\d{1,3}(?:\.\d+)?)\s*$/.exec(text);
  if (!m) return null;
  const lat = Number(m[1]);
  const lng = Number(m[2]);
  return Math.abs(lat) <= 90 && Math.abs(lng) <= 180 ? [lat, lng] : null;
}
