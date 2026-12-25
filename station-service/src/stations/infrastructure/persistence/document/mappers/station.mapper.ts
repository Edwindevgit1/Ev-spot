import { Station } from "../../../../domain/station";
import type { StationSchemaClass } from "../entities/station.schema";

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
    station.reviewHistory = (raw.reviewHistory ?? []).map(({ decision, note, reviewedAt }) => ({ decision, note, reviewedAt }));
    station.blocked = raw.blocked;
    station.syncVersion = raw.syncVersion;
    station.syncedVersion = raw.syncedVersion;
    station.noticed = raw.noticed ? { blocked: raw.noticed.blocked, reviewedAt: raw.noticed.reviewedAt } : undefined;
    station.createdAt = raw.createdAt;
    station.updatedAt = raw.updatedAt;
    return station;
  }
}
