import type { LatLng, MapMode } from "../types/map.types";

/** Shown until the browser reports the user's position (or if they refuse). Not a limit: the whole world is navigable. */
export const DEFAULT_CENTER: LatLng = [20.5937, 78.9629];
export const DEFAULT_ZOOM = 4;
export const USER_ZOOM = 14;
export const MIN_ZOOM = 2;
export const MAX_ZOOM = 20;
export const MAX_PITCH_3D = 80;

/** Camera for each mode. Entering 3D keeps the current bearing when the map is already rotated. */
export const CAMERA: Record<MapMode, { pitch: number; bearing: number | null }> = {
  "2d": { pitch: 0, bearing: 0 },
  "3d": { pitch: 62, bearing: null },
};
export const DEFAULT_3D_BEARING = -20;
export const MODE_TRANSITION_MS = 1200;
export const TERRAIN_EXAGGERATION = 1.4;

/**
 * Free, key-less sources. OpenFreeMap serves OpenStreetMap vector tiles (with building heights);
 * AWS "Terrarium" tiles are the elevation model behind the 3D relief.
 */
export const VECTOR_STYLE_URL = "https://tiles.openfreemap.org/styles/liberty";
export const GLYPHS_URL = "https://tiles.openfreemap.org/fonts/{fontstack}/{range}.pbf";
export const TERRAIN_TILES = {
  url: "https://s3.amazonaws.com/elevation-tiles-prod/terrarium/{z}/{x}/{y}.png",
  maxzoom: 15,
  attribution: "Terrain: Mapzen / AWS Open Data",
};

/** Optional. Enables the Google basemap through the Map Tiles API. Restrict the key by HTTP referrer. */
export const GOOGLE_MAPS_API_KEY = (import.meta.env.VITE_GOOGLE_MAPS_API_KEY as string | undefined) || undefined;

/** Geocoding. Nominatim's policy allows search-on-submit (not type-ahead) at about one request a second. */
export const GEOCODER_URL = "https://nominatim.openstreetmap.org/search";
