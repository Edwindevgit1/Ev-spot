import type { IRouteResponseDTO, LatLng, TravelMode } from "../dtos/map.dto.js";

/** Anything that can plan a drive or a walk. OSRM today; swappable without touching the controller. */
export interface IRoutingService {
  getRoute(from: LatLng, to: LatLng, mode: TravelMode): Promise<IRouteResponseDTO>;
}
