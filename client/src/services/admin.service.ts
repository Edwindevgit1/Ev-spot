import { API_ROUTES } from "../constants/apiRoutes";
import type { ApiEnvelope } from "../types/auth.types";
import api from "./api";
import type { OwnerStation, ReviewStatus } from "../modules/station/services/station.service";

export interface StationOwner {
  id: string;
  name: string;
  email: string;
  phone?: string;
  ownerStatus: "pending" | "approved" | "rejected";
  blocked: boolean;
  createdAt: string;
}

/** One station owner and every station they listed. Admin only. */
export interface StationOwnerDetail {
  owner: StationOwner;
  stations: OwnerStation[];
}

/** One station owner with their stations, for the owner detail page. Admin only. */
export const getStationOwner = async (id: string): Promise<StationOwnerDetail> => {
  const response = await api.get<ApiEnvelope<StationOwnerDetail>>(API_ROUTES.ADMIN.ownerDetail(id));
  return response.data.data!;
};

/** Every station owner, pending ones first. Admin only. */
export const getStationOwners = async (): Promise<StationOwner[]> => {
  const response = await api.get<ApiEnvelope<{ owners: StationOwner[] }>>(API_ROUTES.ADMIN.OWNERS);
  return response.data.data!.owners;
};

/** Blocks an owner: they are signed out and cannot log in until unblocked. They are told by notification. */
export const blockStationOwner = async (id: string): Promise<StationOwner> => {
  const response = await api.patch<ApiEnvelope<{ owner: StationOwner }>>(API_ROUTES.ADMIN.blockOwner(id));
  return response.data.data!.owner;
};

/** Lets a blocked owner log in again. They are told by notification. */
export const unblockStationOwner = async (id: string): Promise<StationOwner> => {
  const response = await api.patch<ApiEnvelope<{ owner: StationOwner }>>(API_ROUTES.ADMIN.unblockOwner(id));
  return response.data.data!.owner;
};

/** Rejects an owner's request. They are told by notification. */
export const rejectStationOwner = async (id: string): Promise<StationOwner> => {
  const response = await api.patch<ApiEnvelope<{ owner: StationOwner }>>(API_ROUTES.ADMIN.rejectOwner(id));
  return response.data.data!.owner;
};

/** Approves an owner. They are told by notification. */
export const approveStationOwner = async (id: string): Promise<StationOwner> => {
  const response = await api.patch<ApiEnvelope<{ owner: StationOwner }>>(API_ROUTES.ADMIN.approveOwner(id));
  return response.data.data!.owner;
};

/** A station awaiting or past review, with the owner who listed it. */
/** One past decision and the note the owner was sent. */
export interface ReviewEntry {
  decision: ReviewStatus;
  note?: string;
  reviewedAt: string;
}

export interface StationForReview extends OwnerStation {
  owner: { name: string; email: string; phone?: string; blocked: boolean };
  /** Every decision so far, newest first. */
  reviewHistory: ReviewEntry[];
  blocked: boolean;
}

/** Station profiles for review. Pass a status to filter, or none for all. Admin only. */
export const getStationsForReview = async (status?: ReviewStatus): Promise<StationForReview[]> => {
  const response = await api.get<ApiEnvelope<{ stations: StationForReview[] }>>(API_ROUTES.ADMIN.STATIONS, {
    params: status ? { status } : undefined,
  });
  return response.data.data!.stations;
};

/** One station for the review detail page. Admin only. */
export const getStationForReview = async (id: string): Promise<StationForReview> => {
  const response = await api.get<ApiEnvelope<{ station: StationForReview }>>(API_ROUTES.ADMIN.station(id));
  return response.data.data!.station;
};

/** Hides a station from drivers and shows it as suspended. The owner is told the reason by notification. */
export const blockStation = async (id: string, reason: string): Promise<StationForReview> => {
  const response = await api.patch<ApiEnvelope<{ station: StationForReview }>>(API_ROUTES.ADMIN.blockStation(id), { reason });
  return response.data.data!.station;
};

/** Shows a blocked station to drivers again. The owner is told by notification. */
export const unblockStation = async (id: string): Promise<StationForReview> => {
  const response = await api.patch<ApiEnvelope<{ station: StationForReview }>>(API_ROUTES.ADMIN.unblockStation(id));
  return response.data.data!.station;
};

/** Approves a station profile, or asks for a correction or rejects it with a note. The owner is told by notification. */
export const reviewStation = async (
  id: string,
  decision: "approved" | "rejected" | "needs_correction",
  note?: string,
): Promise<StationForReview> => {
  const response = await api.patch<ApiEnvelope<{ station: StationForReview }>>(API_ROUTES.ADMIN.reviewStation(id), {
    decision,
    ...(note ? { note } : {}),
  });
  return response.data.data!.station;
};
