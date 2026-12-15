import { ERROR_CODES } from "../../../shared/constants/errorCodes.js";
import { MAP_MESSAGES } from "../../../shared/constants/messages.js";
import { StatusCode } from "../../../shared/constants/statusCode.js";
import { AppError } from "../../../shared/errors/AppError.js";
import type { IRouteResponseDTO, LatLng, TravelMode } from "../dtos/map.dto.js";
import type { IRoutingService } from "../interfaces/IRoutingService.js";

interface OsrmResponse {
  code: string;
  routes?: { distance: number; duration: number; geometry: { coordinates: [number, number][] } }[];
}

/** OSRM profile per travel mode. A server runs one profile, so walking may need its own server (see OSRM_WALKING_URL). */
const PROFILE: Record<TravelMode, string> = { driving: "driving", walking: "foot" };

/** Talks to OSRM servers. OSRM wants lng,lat; the rest of the app uses lat,lng, so this is the only place that flips. */
export class OsrmRoutingService implements IRoutingService {
  private _baseUrl: string;
  private _walkingUrl: string;
  constructor(
    baseUrl: string,
    walkingBaseUrl: string,
    private _timeoutMs = 8000,
  ) {
    this._baseUrl = baseUrl.replace(/\/$/, "");
    this._walkingUrl = walkingBaseUrl.replace(/\/$/, "");
  }

  async getRoute(from: LatLng, to: LatLng, mode: TravelMode): Promise<IRouteResponseDTO> {
    const coords = `${from[1]},${from[0]};${to[1]},${to[0]}`;
    const base = mode === "walking" ? this._walkingUrl : this._baseUrl;
    let body: OsrmResponse;
    try {
      const res = await fetch(`${base}/route/v1/${PROFILE[mode]}/${coords}?overview=full&geometries=geojson`, { signal: AbortSignal.timeout(this._timeoutMs) });
      // OSRM answers 400 with code NoRoute / NoSegment for unroutable points; other failures are ours to report.
      if (!res.ok && res.status !== 400) throw new Error(`OSRM ${res.status}`);
      body = (await res.json()) as OsrmResponse;
    } catch {
      throw new AppError(MAP_MESSAGES.ROUTING_UNAVAILABLE, StatusCode.BAD_GATEWAY, ERROR_CODES.ROUTING_UNAVAILABLE);
    }
    // "Invalid..." means the request itself was refused, e.g. the server does not serve this profile. That is a setup problem, not a missing route.
    if (body.code?.startsWith("Invalid")) throw new AppError(MAP_MESSAGES.ROUTING_UNAVAILABLE, StatusCode.BAD_GATEWAY, ERROR_CODES.ROUTING_UNAVAILABLE);
    const route = body.routes?.[0];
    if (body.code !== "Ok" || !route) throw new AppError(MAP_MESSAGES.NO_ROUTE, StatusCode.NOT_FOUND, ERROR_CODES.NO_ROUTE);
    return {
      path: joinToEndpoints(
        from,
        route.geometry.coordinates.map(([lng, lat]) => [lat, lng] as LatLng),
        to,
      ),
      distanceMeters: route.distance,
      durationSeconds: route.duration,
    };
  }
}

/**
 * OSRM snaps each point to the nearest road, so its geometry starts and ends on the road, not on the
 * point the user picked (a pin inside a plot or off the road). Prepend and append the picked points so
 * the drawn line reaches them. Only added when they differ, so a geometry that already starts/ends there is untouched.
 */
function joinToEndpoints(from: LatLng, path: LatLng[], to: LatLng): LatLng[] {
  const out = [...path];
  if (out.length === 0 || !samePoint(out[0]!, from)) out.unshift(from);
  if (!samePoint(out[out.length - 1]!, to)) out.push(to);
  return out;
}

const samePoint = (a: LatLng, b: LatLng) => a[0] === b[0] && a[1] === b[1];
