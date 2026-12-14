import { DEFAULT_TARIFF_PAISE_PER_KWH, type IStation } from "../models/station.model.js";
import type { IAdminStationResponseDTO, IPublicStationDTO, IStationResponseDTO } from "../dtos/station.dto.js";

/** Controllers never return Mongoose documents. Only these fields leave the server. */
export const toStationDTO = (s: IStation): IStationResponseDTO => ({
  id: s._id.toString(),
  code: s.code,
  name: s.name,
  address: s.address,
  latitude: s.latitude,
  longitude: s.longitude,
  connectors: s.connectors.map((c) => ({ type: c.type, ...(c.powerKw !== undefined ? { powerKw: c.powerKw } : {}) })),
  tariffPaisePerKwh: s.tariffPaisePerKwh ?? DEFAULT_TARIFF_PAISE_PER_KWH,
  status: s.status,
  providerType: s.providerType,
  reviewStatus: s.reviewStatus,
  ...(s.reviewNote ? { reviewNote: s.reviewNote } : {}),
  blocked: !!s.blocked,
  ...(s.blocked && s.blockReason ? { blockReason: s.blockReason } : {}),
  createdAt: s.createdAt.toISOString(),
  updatedAt: s.updatedAt.toISOString(),
  ...(s.reviewedAt ? { reviewedAt: s.reviewedAt.toISOString() } : {}),
});

/** What a driver's map gets. No owner, no review details. */
export const toPublicStationDTO = (s: IStation): IPublicStationDTO => ({
  id: s._id.toString(),
  code: s.code,
  name: s.name,
  address: s.address,
  latitude: s.latitude,
  longitude: s.longitude,
  connectors: s.connectors.map((c) => ({ type: c.type, ...(c.powerKw !== undefined ? { powerKw: c.powerKw } : {}) })),
  tariffPaisePerKwh: s.tariffPaisePerKwh ?? DEFAULT_TARIFF_PAISE_PER_KWH,
  status: s.status,
});

/** The owner's name and email come from a populated ownerId. Only the admin view uses this. */
export const toAdminStationDTO = (s: IStation & { ownerId: unknown }): IAdminStationResponseDTO => {
  const owner = s.ownerId as { _id?: { toString(): string }; name?: string; email?: string; phone?: string; blocked?: boolean } | null;
  return {
    ...toStationDTO(s),
    // While the owner is blocked the station is shown as temporarily unavailable, and comes back when they are unblocked.
    owner: { id: owner?._id?.toString() ?? "", name: owner?.name ?? "", email: owner?.email ?? "", blocked: !!owner?.blocked, ...(owner?.phone ? { phone: owner.phone } : {}) },
    reviewHistory: [...(s.reviewHistory ?? [])].reverse().map((h) => ({ decision: h.decision, ...(h.note ? { note: h.note } : {}), reviewedAt: h.reviewedAt.toISOString() })),
  };
};
