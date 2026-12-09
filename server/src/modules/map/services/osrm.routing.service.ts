import { ERROR_CODES } from "../../../shared/constants/errorCodes.js";
import { MAP_MESSAGES } from "../../../shared/constants/messages.js";
import { StatusCode } from "../../../shared/constants/statusCode.js";
import { AppError } from "../../../shared/errors/AppError.js";
import type { IRouteResponseDTO, LatLng } from "../dtos/map.dto.js";
import type { IRoutingService } from "../interfaces/IRoutingService.js";

interface OsrmResponse {
  code: string;
  routes?: { distance: number; duration: number; geometry: { coordinates: [number, number][] } }[];
}

/** Talks to an OSRM server. OSRM wants lng,lat; the rest of the app uses lat,lng, so this is the only place that flips. */
export class OsrmRoutingService implements IRoutingService {
  private _baseUrl: string;
  constructor(
    baseUrl: string,
    private _timeoutMs = 8000,
  ) {
    this._baseUrl = baseUrl.replace(/\/$/, "");
  }

  async getDrivingRoute(from: LatLng, to: LatLng): Promise<IRouteResponseDTO> {
    const coords = `${from[1]},${from[0]};${to[1]},${to[0]}`;
    let body: OsrmResponse;
    try {
      const res = await fetch(`${this._baseUrl}/route/v1/driving/${coords}?overview=full&geometries=geojson`, { signal: AbortSignal.timeout(this._timeoutMs) });
      // OSRM answers 400 with code NoRoute / NoSegment for unroutable points; other failures are ours to report.
      if (!res.ok && res.status !== 400) throw new Error(`OSRM ${res.status}`);
      body = (await res.json()) as OsrmResponse;
    } catch {
      throw new AppError(MAP_MESSAGES.ROUTING_UNAVAILABLE, StatusCode.BAD_GATEWAY, ERROR_CODES.ROUTING_UNAVAILABLE);
    }
    const route = body.routes?.[0];
    if (body.code !== "Ok" || !route) throw new AppError(MAP_MESSAGES.NO_ROUTE, StatusCode.NOT_FOUND, ERROR_CODES.NO_ROUTE);
    return {
      path: route.geometry.coordinates.map(([lng, lat]) => [lat, lng] as LatLng),
      distanceMeters: route.distance,
      durationSeconds: route.duration,
    };
  }
}
