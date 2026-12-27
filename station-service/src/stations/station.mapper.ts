import type { Account } from "../clients/user/user.client";
import { DEFAULT_TARIFF_PAISE_PER_KWH, type Station } from "./domain/station";
import type { AdminStationDto, PublicStationDto, StationDto } from "./dto/responses.dto";

const connectorList = (list: Station["connectors"]) => list.map((c) => ({ type: c.type, ...(c.powerKw !== undefined && c.powerKw !== null ? { powerKw: c.powerKw } : {}) }));
const connectors = (s: Station) => connectorList(s.connectors);

const pendingChange = ({ submittedAt, connectors: list, ...fields }: NonNullable<Station["pendingChange"]>) => ({
  ...fields,
  ...(list ? { connectors: connectorList(list) } : {}),
  submittedAt: submittedAt.toISOString(),
});

/** Controllers never return a station as it is. Only these fields leave the service. */
export const toStationDto = (s: Station): StationDto => ({
  id: s.id,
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
  ...(s.pendingChange ? { pendingChange: pendingChange(s.pendingChange) } : {}),
  ...(s.changeDecision?.decision === "rejected" ? { changeRejectionNote: s.changeDecision.note } : {}),
  blocked: !!s.blocked,
  ...(s.blocked && s.blockReason ? { blockReason: s.blockReason } : {}),
  createdAt: s.createdAt.toISOString(),
  updatedAt: s.updatedAt.toISOString(),
  ...(s.reviewedAt ? { reviewedAt: s.reviewedAt.toISOString() } : {}),
});

/** The owner comes from the user service. Only the admin view uses this. */
export const toAdminStationDto = (s: Station, owner: Account | undefined): AdminStationDto => ({
  ...toStationDto(s),
  // While the owner is blocked the station is shown as temporarily unavailable, and comes back when they are unblocked.
  owner: { id: s.ownerId, name: owner?.name ?? "", email: owner?.email ?? "", blocked: !!owner?.blocked, ...(owner?.phone ? { phone: owner.phone } : {}) },
  reviewHistory: [...(s.reviewHistory ?? [])]
    .reverse()
    .map((h) => ({ decision: h.decision, ...(h.note ? { note: h.note } : {}), reviewedAt: h.reviewedAt.toISOString(), ...(h.change ? { change: true } : {}) })),
});

/** What a driver's map gets. No owner, no review details. */
export const toPublicStationDto = (s: Station): PublicStationDto => ({
  id: s.id,
  code: s.code,
  name: s.name,
  address: s.address,
  latitude: s.latitude,
  longitude: s.longitude,
  connectors: connectors(s),
  tariffPaisePerKwh: s.tariffPaisePerKwh ?? DEFAULT_TARIFF_PAISE_PER_KWH,
  status: s.status,
});
