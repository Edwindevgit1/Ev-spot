import type { ChargerStatus } from "../../../components/ui/status-badge";

/** [latitude, longitude]. MapLibre wants [lng, lat]: convert with `toLngLat` in lib/geo.ts only. */
export type LatLng = [lat: number, lng: number];

export interface UserPosition {
  position: LatLng;
  /** Accuracy radius in metres. */
  accuracy: number;
}

export type GeoStatus = "idle" | "locating" | "ready" | "denied" | "unavailable" | "unsupported";

export interface DrivingRoute {
  /** Path as [lat, lng] pairs. */
  path: LatLng[];
  distanceMeters: number;
  durationSeconds: number;
}

/** "default" is the vector basemap. "google" is the optional Google raster basemap (needs a key). */
export type Basemap = "default" | "google";

export type MapMode = "2d" | "3d";
/** How the trip is made. Walking uses the server's foot routing. */
export type TravelMode = "driving" | "walking";
export type ResolvedTheme = "light" | "dark";

/** Geographic box in degrees. Longitudes are always within [-180, 180]; a box crossing the antimeridian is not split. */
export interface MapBounds {
  west: number;
  south: number;
  east: number;
  north: number;
}

export interface Viewport {
  bounds: MapBounds;
  zoom: number;
}

export interface Connector {
  type: string;
  powerKw?: number;
}

/** A charging station as the map needs it. Built from the backend response in services/stations.service.ts. */
export interface Station {
  id: string;
  /** Public code, e.g. EVS-000001. */
  code?: string;
  name: string;
  position: LatLng;
  status: ChargerStatus;
  address?: string;
  connectors?: Connector[];
  /** What the station charges per kWh, in paise. */
  tariffPaisePerKwh?: number;
}

export type StationsStatus = "idle" | "loading" | "ready" | "unavailable";

/** A place from the geocoder. */
export interface Place {
  id: string;
  label: string;
  position: LatLng;
  /** Suggested viewport for the place (a city is bigger than a street). */
  bounds?: MapBounds;
  /** Zoom to use when there is no usable `bounds`. */
  zoom?: number;
}

/** Asks the map to move somewhere. `tick` makes repeated requests for the same place still fire. */
export interface FocusRequest {
  tick: number;
  position: LatLng;
  bounds?: MapBounds;
  zoom?: number;
}
