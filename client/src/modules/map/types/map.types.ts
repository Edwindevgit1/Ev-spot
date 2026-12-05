export type LatLng = [lat: number, lng: number];

export interface UserPosition {
  position: LatLng;
  /** Accuracy radius in metres. */
  accuracy: number;
}

export type GeoStatus = "idle" | "locating" | "ready" | "denied" | "unavailable" | "unsupported";

export interface DrivingRoute {
  /** Path as [lat, lng] pairs, ready for a Leaflet polyline. */
  path: LatLng[];
  distanceMeters: number;
  durationSeconds: number;
}

export type Basemap = "osm" | "google";
