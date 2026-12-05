import { GEOCODER_URL } from "../config/map.config";
import type { MapBounds, Place } from "../types/map.types";

interface NominatimResult {
  place_id: number;
  display_name: string;
  lat: string;
  lon: string;
  /** [south, north, west, east] as strings. */
  boundingbox?: [string, string, string, string];
  /** OSM address rank: about 4 for a country, 8 a state, 16 a city, 30 a building. */
  place_rank?: number;
}

/** A sensible zoom for a place of this size, used when its bounding box cannot be trusted. */
const zoomForRank = (rank = 16) => (rank <= 4 ? 4 : rank <= 8 ? 8 : rank <= 12 ? 9 : rank <= 16 ? 11 : rank <= 20 ? 13 : rank <= 26 ? 15 : 17);

/**
 * Regions such as Tokyo Metropolis include far-off islands, so the middle of their box is out at sea.
 * A box is only used when the place's own point sits near its middle; otherwise we fly to the point.
 */
function usableBounds(b: MapBounds | undefined, [lat, lng]: [number, number]): MapBounds | undefined {
  if (!b) return undefined;
  const nearMiddle = Math.abs(lat - (b.south + b.north) / 2) <= 0.25 * (b.north - b.south) && Math.abs(lng - (b.west + b.east) / 2) <= 0.25 * (b.east - b.west);
  return nearMiddle ? b : undefined;
}

/**
 * Worldwide place search through OpenStreetMap's Nominatim. Only the typed text is sent: no account or location data.
 * Swap this one function to move to another geocoder (Photon, Geoapify, Mapbox...) without touching the UI.
 */
export async function searchPlaces(query: string, signal?: AbortSignal): Promise<Place[]> {
  const url = new URL(GEOCODER_URL);
  url.search = new URLSearchParams({ format: "jsonv2", q: query, limit: "6" }).toString();
  const res = await fetch(url, { signal, headers: { Accept: "application/json" } });
  if (!res.ok) throw new Error("Search is unavailable right now.");
  const rows = (await res.json()) as NominatimResult[];
  return rows.map((r) => {
    const [south, north, west, east] = (r.boundingbox ?? []).map(Number);
    const raw: MapBounds | undefined =
      [south, north, west, east].every((n) => Number.isFinite(n)) ? { south: south!, north: north!, west: west!, east: east! } : undefined;
    const position: [number, number] = [Number(r.lat), Number(r.lon)];
    return { id: String(r.place_id), label: r.display_name, position, bounds: usableBounds(raw, position), zoom: zoomForRank(r.place_rank) };
  });
}
