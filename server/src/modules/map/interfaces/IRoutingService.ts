import type { IRouteResponseDTO, LatLng } from "../dtos/map.dto.js";

/** Anything that can plan a drive. OSRM today; swappable without touching the controller. */
export interface IRoutingService {
  getDrivingRoute(from: LatLng, to: LatLng): Promise<IRouteResponseDTO>;
}
