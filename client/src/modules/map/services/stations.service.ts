import { API_ROUTES } from "../../../constants/apiRoutes";
import api from "../../../services/api";
import type { ApiEnvelope } from "../../../types/auth.types";
import type { MapBounds, Station } from "../../../lib/map/map.types";
import { isValidStation, type StationDto, toStation } from "../../../lib/map/stations";

/** Stations inside a bounding box. Entries without a usable id or position are dropped, not guessed. */
export async function fetchStations(bounds: MapBounds, signal?: AbortSignal): Promise<Station[]> {
  const bbox = [bounds.west, bounds.south, bounds.east, bounds.north].map((n) => n.toFixed(5)).join(",");
  const res = await api.get<ApiEnvelope<StationDto[]>>(API_ROUTES.MAP.STATIONS, { params: { bbox }, signal });
  return (res.data.data ?? []).filter(isValidStation).map(toStation);
}
