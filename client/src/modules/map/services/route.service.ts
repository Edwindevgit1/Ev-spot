import { API_ROUTES } from "../../../constants/apiRoutes";
import api from "../../../services/api";
import type { ApiEnvelope } from "../../../types/auth.types";
import type { DrivingRoute, LatLng, TravelMode } from "../../../lib/map/map.types";

/** Fastest route by car or on foot, planned by the server's map module (which asks OSRM). Signed-in users only. */
export async function fetchRoute(from: LatLng, to: LatLng, mode: TravelMode, signal?: AbortSignal): Promise<DrivingRoute> {
  const res = await api.get<ApiEnvelope<DrivingRoute>>(API_ROUTES.MAP.ROUTE, {
    params: { from: from.join(","), to: to.join(","), mode },
    signal,
  });
  return res.data.data!;
}
