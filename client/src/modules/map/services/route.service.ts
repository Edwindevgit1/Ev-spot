import { API_ROUTES } from "../../../constants/apiRoutes";
import api from "../../../services/api";
import type { ApiEnvelope } from "../../../types/auth.types";
import type { DrivingRoute, LatLng } from "../types/map.types";

/** Fastest driving route, planned by the server's map module (which asks OSRM). Signed-in users only. */
export async function fetchDrivingRoute(from: LatLng, to: LatLng, signal?: AbortSignal): Promise<DrivingRoute> {
  const res = await api.get<ApiEnvelope<DrivingRoute>>(API_ROUTES.MAP.ROUTE, {
    params: { from: from.join(","), to: to.join(",") },
    signal,
  });
  return res.data.data!;
}
