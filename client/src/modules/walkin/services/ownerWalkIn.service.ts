import { API_ROUTES } from "../../../constants/apiRoutes";
import api from "../../../services/api";
import type { ApiEnvelope } from "../../../types/auth.types";
import type { OwnerWalkInDetail, OwnerWalkInRow } from "../constants/walkIn.types";

export const listOwnerWalkIns = async (): Promise<OwnerWalkInRow[]> => {
  const res = await api.get<ApiEnvelope<{ walkIns: OwnerWalkInRow[] }>>(API_ROUTES.OWNER_WALK_INS);
  return res.data.data!.walkIns;
};

export const getOwnerWalkIn = async (id: string): Promise<OwnerWalkInDetail> => {
  const res = await api.get<ApiEnvelope<{ walkIn: OwnerWalkInDetail }>>(API_ROUTES.ownerWalkIn(id));
  return res.data.data!.walkIn;
};

/** Reserves a charger of the station for the driver. */
export const acceptWalkIn = async (id: string, chargerIndex: number): Promise<OwnerWalkInDetail> => {
  const res = await api.patch<ApiEnvelope<{ walkIn: OwnerWalkInDetail }>>(API_ROUTES.ownerWalkInAction(id, "accept"), { chargerIndex });
  return res.data.data!.walkIn;
};

/** Cancels a request the station has not reserved yet, with the reason the driver is told. */
export const cancelRequest = async (id: string, reason: string): Promise<OwnerWalkInDetail> => {
  const res = await api.patch<ApiEnvelope<{ walkIn: OwnerWalkInDetail }>>(API_ROUTES.ownerWalkInAction(id, "reject"), { reason });
  return res.data.data!.walkIn;
};

/** Cancels a reserved charger before charging starts, with a reason. */
export const cancelReservation = async (id: string, reason: string): Promise<OwnerWalkInDetail> => {
  const res = await api.patch<ApiEnvelope<{ walkIn: OwnerWalkInDetail }>>(API_ROUTES.ownerWalkInAction(id, "cancel"), { reason });
  return res.data.data!.walkIn;
};

/** Charging starts with the battery levels, in percent. */
export const startWalkIn = async (id: string, socCurrent: number, socTarget: number): Promise<OwnerWalkInDetail> => {
  const res = await api.patch<ApiEnvelope<{ walkIn: OwnerWalkInDetail }>>(API_ROUTES.ownerWalkInAction(id, "start"), { socCurrent, socTarget });
  return res.data.data!.walkIn;
};

/** Charging is done: the energy the charger delivered, in kWh. The driver then pays the exact cost. */
export const finishWalkIn = async (id: string, consumedKwh: number): Promise<OwnerWalkInDetail> => {
  const res = await api.patch<ApiEnvelope<{ walkIn: OwnerWalkInDetail }>>(API_ROUTES.ownerWalkInAction(id, "finish"), { consumedKwh });
  return res.data.data!.walkIn;
};
