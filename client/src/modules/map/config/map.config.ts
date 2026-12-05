import type { LatLng } from "../types/map.types";

/** Shown until the browser reports the user's position (or if they refuse). */
export const DEFAULT_CENTER: LatLng = [20.5937, 78.9629];
export const DEFAULT_ZOOM = 5;
export const USER_ZOOM = 14;

export const OSM_TILES = {
  url: "https://tile.openstreetmap.org/{z}/{x}/{y}.png",
  attribution: '&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a> contributors',
  maxZoom: 19,
};

/** Optional. Enables the Google basemap through the Map Tiles API. Restrict the key by HTTP referrer. */
export const GOOGLE_MAPS_API_KEY = (import.meta.env.VITE_GOOGLE_MAPS_API_KEY as string | undefined) || undefined;
