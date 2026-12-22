import type { IAdminStationResponseDTO, IStationCopyDTO, IStationResponseDTO } from "@/dtos/station.dto";
import type { IAccount } from "@/interfaces/service/clients/IUserServiceClient";
import { DEFAULT_TARIFF_PAISE_PER_KWH, type IStation } from "@/models/station/station.model";

const connectors = (s: IStation) => s.connectors.map((c) => ({ type: c.type, ...(c.powerKw !== undefined && c.powerKw !== null ? { powerKw: c.powerKw } : {}) }));

/** Controllers never return Mongoose documents. Only these fields leave the service. */
export const toStationDTO = (s: IStation): IStationResponseDTO => ({
  id: s._id.toString(),
  code: s.code,
  name: s.name,
  address: s.address,
  latitude: s.latitude,
  longitude: s.longitude,
  connectors: connectors(s),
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

/** The owner comes from the user service. Only the admin view uses this. */
export const toAdminStationDTO = (s: IStation, owner: IAccount | undefined): IAdminStationResponseDTO => ({
  ...toStationDTO(s),
  // While the owner is blocked the station is shown as temporarily unavailable, and comes back when they are unblocked.
  owner: { id: s.ownerId.toString(), name: owner?.name ?? "", email: owner?.email ?? "", blocked: !!owner?.blocked, ...(owner?.phone ? { phone: owner.phone } : {}) },
  reviewHistory: [...(s.reviewHistory ?? [])].reverse().map((h) => ({ decision: h.decision, ...(h.note ? { note: h.note } : {}), reviewedAt: h.reviewedAt.toISOString() })),
});

export const toStationCopyDTO = (s: IStation): IStationCopyDTO => ({
  id: s._id.toString(),
  ownerId: s.ownerId.toString(),
  code: s.code,
  name: s.name,
  address: s.address,
  latitude: s.latitude,
  longitude: s.longitude,
  connectors: connectors(s),
  ...(s.tariffPaisePerKwh ? { tariffPaisePerKwh: s.tariffPaisePerKwh } : {}),
  status: s.status,
  providerType: s.providerType,
  reviewStatus: s.reviewStatus,
  reviewNote: s.reviewNote ?? "",
  ...(s.reviewedAt ? { reviewedAt: s.reviewedAt.toISOString() } : {}),
  blocked: !!s.blocked,
  blockReason: s.blockReason ?? "",
  createdAt: s.createdAt.toISOString(),
  updatedAt: s.updatedAt.toISOString(),
});
