import type { Place } from "../../../lib/map/map.types";

/**
 * The trip start the driver picked, kept for this tab (sessionStorage) so that a refresh does not lose it. It is stored
 * per account, so another person signing in on the same tab does not get it.
 */
const key = (userId: string) => `ev_trip_start:${userId}`;

export function readSavedStart(userId: string): Place | null {
  try {
    const saved = JSON.parse(sessionStorage.getItem(key(userId)) ?? "null") as Place | null;
    return saved && typeof saved.label === "string" && Array.isArray(saved.position) && saved.position.every(Number.isFinite) ? saved : null;
  } catch {
    return null; // storage blocked, or not something we wrote
  }
}

/** Null means "my current location", so nothing is kept. */
export function saveStart(userId: string, start: Place | null): void {
  try {
    if (start) sessionStorage.setItem(key(userId), JSON.stringify(start));
    else sessionStorage.removeItem(key(userId));
  } catch {
    /* storage blocked: the start lasts until the page is reloaded */
  }
}
