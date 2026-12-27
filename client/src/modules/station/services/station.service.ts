import { API_ROUTES } from "../../../constants/apiRoutes";
import api from "../../../services/api";
import type { ApiEnvelope } from "../../../types/auth.types";

/** The connector types an owner can pick. Must match the server's list. */
export const CONNECTOR_TYPES = ["CCS2", "CCS1", "CHAdeMO", "Type 2", "Type 1", "GB/T", "Tesla"] as const;
export type ConnectorType = (typeof CONNECTOR_TYPES)[number];

/** "suspended" is set by an admin block. Owners cannot pick it. */
export type StationStatus = "available" | "busy" | "offline" | "suspended";
/** House owner or commercial station owner. Must match the server's list. */
export type ProviderType = "house_owner" | "station_owner";
/** The admin's decision on a station profile. Edited details go back to pending. */
export type ReviewStatus = "pending" | "approved" | "rejected" | "needs_correction";

/** An edit to an approved station that waits for an admin. Only the fields that differ are there. */
export type PendingChange = Partial<Pick<NewStation, "name" | "address" | "latitude" | "longitude" | "connectors" | "providerType">> & { submittedAt: string };

export interface OwnerStation {
  id: string;
  /** Public code, e.g. EVS-000001. */
  code?: string;
  name: string;
  address: string;
  latitude: number;
  longitude: number;
  connectors: { type: ConnectorType; powerKw?: number }[];
  /** What the station charges per kWh, in paise. */
  tariffPaisePerKwh: number;
  status: StationStatus;
  providerType: ProviderType;
  reviewStatus: ReviewStatus;
  /** The admin's note. Shown when the station was rejected or needs correction. */
  reviewNote?: string;
  /** While this is there, the station still shows the details above. */
  pendingChange?: PendingChange;
  /** Why the last edit was rejected. */
  changeRejectionNote?: string;
  /** Hidden from drivers by an admin until unblocked. */
  blocked?: boolean;
  /** Why the admin blocked it. Shown while the station is blocked. */
  blockReason?: string;
  createdAt: string;
  updatedAt?: string;
  reviewedAt?: string;
}

export interface NewStation {
  name: string;
  address: string;
  latitude: number;
  longitude: number;
  connectors: { type: ConnectorType; powerKw?: number }[];
  providerType: ProviderType;
  /** Price per kWh, in paise. */
  tariffPaisePerKwh?: number;
}

/** Any subset of a station's fields. The server changes only the ones sent. */
export type StationPatch = Partial<NewStation> & { status?: StationStatus };

/** The signed-in owner's own stations, newest first. */
export const listMyStations = async (): Promise<OwnerStation[]> => {
  const response = await api.get<ApiEnvelope<{ stations: OwnerStation[] }>>(API_ROUTES.STATIONS);
  return response.data.data!.stations;
};

/** Adds a station for the signed-in owner. Only approved owners can. */
export const addMyStation = async (station: NewStation): Promise<OwnerStation> => {
  const response = await api.post<ApiEnvelope<{ station: OwnerStation }>>(API_ROUTES.STATIONS, station);
  return response.data.data!.station;
};

/** Permanently removes one of the signed-in owner's stations. Refused while an admin has it blocked. */
export const deleteMyStation = async (id: string): Promise<void> => {
  await api.delete<ApiEnvelope<{ id: string }>>(`${API_ROUTES.STATIONS}/${id}`);
};

/** Sends a rejected or corrected station back to the admin queue, with its details unchanged. */
export const resubmitMyStation = async (id: string): Promise<OwnerStation> => {
  const response = await api.post<ApiEnvelope<{ station: OwnerStation }>>(`${API_ROUTES.STATIONS}/${id}/resubmit`);
  return response.data.data!.station;
};

/** Edits one of the signed-in owner's stations. Only approved owners can. */
export const updateMyStation = async (id: string, patch: StationPatch): Promise<OwnerStation> => {
  const response = await api.patch<ApiEnvelope<{ station: OwnerStation }>>(`${API_ROUTES.STATIONS}/${id}`, patch);
  return response.data.data!.station;
};
