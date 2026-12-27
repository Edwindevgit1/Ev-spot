import { type PendingChange, REVIEWED_FIELDS, Station } from "../../../../domain/station";
import type { StationSchemaClass } from "../entities/station.schema";

/** Only the fields the change names. */
const pendingChange = (raw: NonNullable<StationSchemaClass["pendingChange"]>): PendingChange => {
  const change: Record<string, unknown> = { submittedAt: raw.submittedAt };
  for (const key of REVIEWED_FIELDS) {
    const value = raw[key];
    if (value !== undefined && value !== null) change[key] = value;
  }
  if (raw.connectors) change.connectors = raw.connectors.map(({ type, powerKw }) => ({ type, powerKw }));
  return change as PendingChange;
};

export class StationMapper {
  static toDomain(raw: StationSchemaClass): Station {
    const station = new Station();
    station.id = raw._id.toString();
    station.code = raw.code;
    station.ownerId = raw.ownerId.toString();
    station.name = raw.name;
    station.address = raw.address;
    station.latitude = raw.latitude;
    station.longitude = raw.longitude;
    station.connectors = raw.connectors.map(({ type, powerKw }) => ({ type, powerKw }));
    station.tariffPaisePerKwh = raw.tariffPaisePerKwh;
    station.status = raw.status;
    station.statusBeforeBlock = raw.statusBeforeBlock;
    station.blockReason = raw.blockReason;
    station.providerType = raw.providerType;
    station.reviewStatus = raw.reviewStatus;
    station.reviewNote = raw.reviewNote;
    station.reviewedAt = raw.reviewedAt;
    station.reviewHistory = (raw.reviewHistory ?? []).map(({ decision, note, reviewedAt, change }) => ({ decision, note, reviewedAt, ...(change ? { change } : {}) }));
    station.pendingChange = raw.pendingChange ? pendingChange(raw.pendingChange) : undefined;
    const answer = raw.changeDecision;
    station.changeDecision = answer ? { decision: answer.decision, note: answer.note, decidedAt: answer.decidedAt } : undefined;
    station.blocked = raw.blocked;
    station.syncVersion = raw.syncVersion;
    station.syncedVersion = raw.syncedVersion;
    station.noticed = raw.noticed ? { blocked: raw.noticed.blocked, reviewedAt: raw.noticed.reviewedAt, changeDecidedAt: raw.noticed.changeDecidedAt } : undefined;
    station.createdAt = raw.createdAt;
    station.updatedAt = raw.updatedAt;
    return station;
  }
}
