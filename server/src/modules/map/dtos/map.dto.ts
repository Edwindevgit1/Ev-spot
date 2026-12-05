export type LatLng = [lat: number, lng: number];

export interface IRouteQueryDTO {
  from: LatLng;
  to: LatLng;
}

export interface IRouteResponseDTO {
  /** [lat, lng] pairs from start to finish. */
  path: LatLng[];
  distanceMeters: number;
  durationSeconds: number;
}
