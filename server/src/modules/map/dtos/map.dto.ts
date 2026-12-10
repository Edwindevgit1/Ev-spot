export type LatLng = [lat: number, lng: number];

/** How the trip is made: by car, or on foot. Walking needs a routing server that serves the foot profile. */
export type TravelMode = "driving" | "walking";

export interface IRouteQueryDTO {
  from: LatLng;
  to: LatLng;
  mode: TravelMode;
}

export interface IRouteResponseDTO {
  /** [lat, lng] pairs from start to finish. */
  path: LatLng[];
  distanceMeters: number;
  durationSeconds: number;
}
