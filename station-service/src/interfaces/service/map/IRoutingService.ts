import type { IRouteResponseDTO, LatLng, TravelMode } from "@/dtos/map.dto";

export interface IRoutingService {
  getRoute(from: LatLng, to: LatLng, mode: TravelMode): Promise<IRouteResponseDTO>;
}
