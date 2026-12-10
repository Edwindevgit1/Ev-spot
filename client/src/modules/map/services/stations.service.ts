import { API_ROUTES } from "../../../constants/apiRoutes";
import api from "../../../services/api";
import type { ApiEnvelope } from "../../../types/auth.types";
import type { ChargerStatus } from "../../../components/ui/status-badge";
import type { Connector, MapBounds, Station } from "../types/map.types";

/** What the backend sends for one station. The map only ever sees `Station`. */
export interface StationDto {
  id?: string;
  _id?: string;
  code?: string;
  name: string;
  latitude: number;
  longitude: number;
  status?: ChargerStatus;
  address?: string;
  connectors?: Connector[];
  tariffPaisePerKwh?: number;
}

const STATUSES: readonly ChargerStatus[] = ["available", "busy", "offline"];

/** A station the map can place: a usable id and a real position. Anything else is dropped, not guessed. */
export const isValidStation = (s: StationDto): boolean =>
  Number.isFinite(s.latitude) && Number.isFinite(s.longitude) && Math.abs(s.latitude) <= 90 && Math.abs(s.longitude) <= 180 && !!(s.id ?? s._id);

/** The map's view of a backend station. */
export const toStation = (s: StationDto): Station => ({
  id: String(s.id ?? s._id),
  code: s.code,
  name: s.name,
  position: [s.latitude, s.longitude],
  // An unknown status is shown as offline: the safe thing to tell a driver.
  status: s.status && STATUSES.includes(s.status) ? s.status : "offline",
  address: s.address,
  connectors: s.connectors,
  tariffPaisePerKwh: s.tariffPaisePerKwh,
});

/** Stations inside a bounding box. Entries without a usable id or position are dropped, not guessed. */
export async function fetchStations(bounds: MapBounds, signal?: AbortSignal): Promise<Station[]> {
  const bbox = [bounds.west, bounds.south, bounds.east, bounds.north].map((n) => n.toFixed(5)).join(",");
  const res = await api.get<ApiEnvelope<StationDto[]>>(API_ROUTES.MAP.STATIONS, { params: { bbox }, signal });
  return (res.data.data ?? []).filter(isValidStation).map(toStation);
}
