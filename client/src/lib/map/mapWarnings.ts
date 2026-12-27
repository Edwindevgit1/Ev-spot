import type { Map as MapLibreMap } from "maplibre-gl";

/**
 * Keeps routine basemap trouble out of the error overlay. Call once, right after a map is created.
 */
export function handleMapWarnings(map: MapLibreMap): void {
  // The basemap style names icons its sprite does not have (atm, office and others). A clear pixel stands in for each.
  map.setMissingStyleImageResolver((id) => {
    if (!map.hasImage(id)) map.addImage(id, { width: 1, height: 1, data: new Uint8Array(4) });
  });
  // Without a listener MapLibre reports every failed tile with console.error. Offline or a rate limit is routine.
  map.on("error", (e) => console.warn("[map]", e.error?.message ?? e));
}
