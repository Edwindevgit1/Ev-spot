export type LatLng = [lat: number, lng: number];

/** How the trip is made: by car, or on foot. Walking needs a routing server that serves the foot profile. */
export const TRAVEL_MODES = ["driving", "walking"] as const;
export type TravelMode = (typeof TRAVEL_MODES)[number];

export interface Route {
  /** [lat, lng] pairs from start to finish. */
  path: LatLng[];
  distanceMeters: number;
  durationSeconds: number;
}

/** A server that knows the roads. */
export abstract class RoutingClient {
  /** Throws NO_ROUTE when there is no way, ROUTING_UNAVAILABLE when the server does not answer. */
  abstract getRoute(from: LatLng, to: LatLng, mode: TravelMode): Promise<Route>;
}
