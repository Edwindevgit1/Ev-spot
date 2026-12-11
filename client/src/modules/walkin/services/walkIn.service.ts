import { API_ROUTES } from "../../../constants/apiRoutes";
import api from "../../../services/api";
import type { ApiEnvelope } from "../../../types/auth.types";
import type { WalkIn } from "../constants/walkIn.types";

export const listWalkIns = async (): Promise<WalkIn[]> => {
  const res = await api.get<ApiEnvelope<{ walkIns: WalkIn[] }>>(API_ROUTES.WALK_INS);
  return res.data.data!.walkIns;
};

/** Asks the station for a charger. The owner checks one and accepts or declines. */
export const requestWalkIn = async (stationId: string, carId: string): Promise<WalkIn> => {
  const res = await api.post<ApiEnvelope<{ walkIn: WalkIn }>>(API_ROUTES.WALK_INS, { stationId, carId });
  return res.data.data!.walkIn;
};

export const cancelWalkIn = async (id: string): Promise<WalkIn> => {
  const res = await api.post<ApiEnvelope<{ walkIn: WalkIn }>>(API_ROUTES.walkInAction(id, "cancel"));
  return res.data.data!.walkIn;
};

/** Pays the exact cost of the finished session from the wallet. */
export const payWalkIn = async (id: string, expectedAmountPaise?: number): Promise<WalkIn> => {
  // The amount the driver was shown: if the station corrected the energy since, the server refuses with AMOUNT_CHANGED and takes nothing.
  const res = await api.post<ApiEnvelope<{ walkIn: WalkIn }>>(API_ROUTES.walkInAction(id, "pay"), expectedAmountPaise === undefined ? undefined : { expectedAmountPaise });
  return res.data.data!.walkIn;
};
