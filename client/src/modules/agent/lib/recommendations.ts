import { useMemo } from "react";
import { isValidStation, toStation } from "../../map/services/stations.service";
import type { LatLng, MapBounds, Station } from "../../map/types/map.types";
import type { CurrentResults } from "../hooks/agentReducer";
import { useExpired } from "../components/cards/freshness";
import type { StationsCard } from "../types";

/*
 * From the assistant's station list to the map. The agent stays the source of what is recommended; the map stays the only
 * thing that draws. This file only translates, using the map's own validation and station mapper (services/stations.service),
 * so there is no second implementation of either. A row that cannot be drawn is reported, never guessed.
 */

export type SuggestedRow = StationsCard["stations"][number];

/** A station the map can draw, with its number in the assistant's list. */
export interface Recommendation {
  station: Station;
  /** The number the assistant gave it (1 is first). The pin shows it. */
  position: number;
}

export interface MappedRecommendations {
  items: Recommendation[];
  /** Rows that could not be drawn: no usable position (or a repeat of a station already listed). They stay in the chat card. */
  unmapped: SuggestedRow[];
}

/**
 * Map stations for a station card. Only fields the card supplies go in; connectors are not supplied, so they stay absent
 * (the map fills them in from its own station list when that station is loaded). A repeated station id is kept once.
 */
export function recommendationsFromCard(card: StationsCard): MappedRecommendations {
  const items: Recommendation[] = [];
  const unmapped: SuggestedRow[] = [];
  const seen = new Set<string>();
  for (const row of card.stations) {
    const dto = {
      id: row.stationId,
      code: row.stationCode,
      name: row.name,
      latitude: row.latitude,
      longitude: row.longitude,
      status: row.ownerReportedStatus,
      address: row.address || undefined,
      tariffPaisePerKwh: row.tariffPaisePerKwh,
    };
    if (seen.has(row.stationId)) continue; // already placed: one marker per station id
    if (!isValidStation(dto) || !row.name) {
      unmapped.push(row);
      continue;
    }
    seen.add(row.stationId);
    items.push({ station: toStation(dto), position: row.position });
  }
  return { items, unmapped };
}

/** The suggestions currently on the map: none unless there is a current, unexpired list. */
export interface ActiveRecommendations {
  items: Recommendation[];
  /** Station id -> number, for the map layer. */
  positions: ReadonlyMap<string, number>;
  byId: ReadonlyMap<string, Recommendation>;
}
const NONE: ActiveRecommendations = { items: [], positions: new Map(), byId: new Map() };

/**
 * What the map shows as the assistant's suggestions. It is worked out from the hook's `currentResults` (the latest station
 * list of the conversation on screen) and the server's own expiry for it, so:
 * - a newer list replaces the older one, because the older is no longer the latest;
 * - an expired list stops being shown the moment the server's time passes (a null expiry never expires);
 * - an older message's list is never brought back: only the latest list counts, and an empty one clears the map.
 * No state of its own is kept, so a late response cannot overwrite a newer one here.
 */
export function useActiveRecommendations(current: CurrentResults | null): ActiveRecommendations {
  const expired = useExpired(current?.expiresAt ?? null);
  const card = current && !expired ? current.card : null;
  return useMemo(() => {
    if (!card) return NONE;
    const { items } = recommendationsFromCard(card);
    return { items, positions: new Map(items.map((r) => [r.station.id, r.position])), byId: new Map(items.map((r) => [r.station.id, r])) };
  }, [card]);
}

/** The base stations plus any suggested station the map has not loaded, each station id once. The loaded one wins (it has more detail). */
export function withRecommendations(base: Station[], items: readonly Recommendation[]): Station[] {
  if (items.length === 0) return base;
  const have = new Set(base.map((s) => s.id));
  const extra = items.filter((r) => !have.has(r.station.id)).map((r) => r.station);
  return extra.length ? [...base, ...extra] : base;
}

/** A box around suggested stations, with a little room. null for one station (the map then centres on it instead). */
export function boundsOfPositions(positions: readonly LatLng[]): MapBounds | null {
  if (positions.length < 2) return null;
  const lats = positions.map((p) => p[0]);
  const lngs = positions.map((p) => p[1]);
  const west = Math.min(...lngs);
  const east = Math.max(...lngs);
  const south = Math.min(...lats);
  const north = Math.max(...lats);
  if (west === east && south === north) return null;
  return { west, east, south, north };
}
