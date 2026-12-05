import { API_ROUTES } from "../constants/apiRoutes";
import type { ApiEnvelope } from "../types/auth.types";
import api from "./api";

export interface StationOwner {
  id: string;
  name: string;
  email: string;
  phone?: string;
  ownerStatus: "pending" | "approved";
  createdAt: string;
}

/** Every station owner, pending ones first. Admin only. */
export const getStationOwners = async (): Promise<StationOwner[]> => {
  const response = await api.get<ApiEnvelope<{ owners: StationOwner[] }>>(API_ROUTES.ADMIN.OWNERS);
  return response.data.data!.owners;
};

/** Approves an owner. They are told by notification. */
export const approveStationOwner = async (id: string): Promise<StationOwner> => {
  const response = await api.patch<ApiEnvelope<{ owner: StationOwner }>>(API_ROUTES.ADMIN.approveOwner(id));
  return response.data.data!.owner;
};
