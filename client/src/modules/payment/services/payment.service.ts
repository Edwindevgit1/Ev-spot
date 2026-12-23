import api from "../../../services/api";
import { API_ROUTES } from "../../../constants/apiRoutes";
import type { ApiEnvelope } from "../../../types/auth.types";
import type { AttentionList, CorrectionPreview } from "../types/payment.types";

export type SessionKind = "booking" | "walk_in";

/** The server prices a proposed correction, so the owner sees the new amount before sending it. Nothing is written. */
export const previewCorrection = async (kind: SessionKind, id: string, consumedKwh: number): Promise<CorrectionPreview> => {
  const url = kind === "booking" ? API_ROUTES.ownerBookingCorrectionPreview(id, consumedKwh) : API_ROUTES.ownerWalkInCorrectionPreview(id, consumedKwh);
  return (await api.get<ApiEnvelope<{ preview: CorrectionPreview }>>(url)).data.data!.preview;
};

/** Sends the correction. Resolves once the server has changed the amount; the caller shows the refreshed session the server returns. */
export const sendCorrection = async <T>(kind: SessionKind, id: string, consumedKwh: number, reason: string): Promise<T> => {
  const url = kind === "booking" ? API_ROUTES.ownerBookingCorrection(id) : API_ROUTES.ownerWalkInCorrection(id);
  const res = await api.patch<ApiEnvelope<{ booking?: T; walkIn?: T }>>(url, { consumedKwh, reason });
  return (kind === "booking" ? res.data.data!.booking : res.data.data!.walkIn) as T;
};

export const getPaymentsNeedingAttention = async (): Promise<AttentionList> => (await api.get<ApiEnvelope<AttentionList>>(API_ROUTES.ADMIN.PAYMENTS_ATTENTION)).data.data!;

/** Closes the energy amount without charging the driver. The server decides whether it is allowed. */
export const writeOffPayment = async (kind: SessionKind, id: string, reason: string): Promise<void> => {
  await api.patch(API_ROUTES.ADMIN.writeOff(kind, id), { reason });
};
