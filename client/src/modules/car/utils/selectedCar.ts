/**
 * The car the driver picked on the map. It lives only in this browser (localStorage), not on the server.
 *
 * The map uses it to show matching chargers, and the charging assistant sends the same car (activeCarOf) with each
 * request as `context.selectedCarId`. The assistant treats it as a hint: it uses the car only if the server lists it
 * among this driver's own cars.
 */
export const SELECTED_CAR_KEY = "ev_selected_car";

export function readSelectedCarId(): string | null {
  try {
    return localStorage.getItem(SELECTED_CAR_KEY);
  } catch {
    return null; // storage blocked
  }
}

export function saveSelectedCarId(id: string): void {
  try {
    localStorage.setItem(SELECTED_CAR_KEY, id);
  } catch {
    /* storage blocked: the choice lasts for this visit only */
  }
}

/** The car in use: the saved choice if it still exists, otherwise the first car. */
export function activeCarOf<T extends { id: string }>(cars: T[] | null | undefined, selectedId: string | null): T | null {
  return cars?.find((c) => c.id === selectedId) ?? cars?.[0] ?? null;
}
