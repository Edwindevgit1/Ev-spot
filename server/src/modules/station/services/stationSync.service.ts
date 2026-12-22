import mongoose from "mongoose";
import { STATION_MESSAGES } from "../../../shared/constants/messages.js";
import type { IStationCopyDTO, IStationSyncRequestDTO } from "../dtos/station.dto.js";
import type { IStationSyncService } from "../interfaces/service/IStationSyncService.js";
import { type IStation, Station, StationTombstone } from "../models/station.model.js";

type Notify = (userId: string, title: string, body: string) => Promise<void>;
type Copy = Pick<IStation, "blocked" | "reviewedAt">;

/** What to tell the owner about this change, if anything. The same words the admin actions used before they moved. */
export function stationNoticesFor(before: Copy | null, after: IStationCopyDTO): [string, string][] {
  const m = STATION_MESSAGES;
  const notices: [string, string][] = [];
  // A new decision has a new review time, also when it is the same decision again. An owner's edit sets it back to
  // pending and keeps the time, so it tells nobody.
  if (after.reviewedAt && after.reviewedAt !== before?.reviewedAt?.toISOString()) {
    if (after.reviewStatus === "approved") notices.push([m.REVIEW_APPROVED_TITLE, m.REVIEW_APPROVED_BODY]);
    else if (after.reviewStatus === "rejected") notices.push([m.REVIEW_REJECTED_TITLE, m.REVIEW_REJECTED_BODY]);
    else if (after.reviewStatus === "needs_correction") notices.push([m.REVIEW_CORRECTION_TITLE, m.REVIEW_CORRECTION_BODY]);
  }
  if (!!before?.blocked !== after.blocked) {
    notices.push(after.blocked ? [m.BLOCKED_TITLE, `${m.BLOCKED_BODY} Reason: ${after.blockReason}`] : [m.UNBLOCKED_TITLE, m.UNBLOCKED_BODY]);
  }
  return notices;
}

/** Keeps this server's copy of each station (see the Station model) in step with the station service. */
export class StationSyncService implements IStationSyncService {
  constructor(private _notify: Notify) {}

  async apply(change: IStationSyncRequestDTO): Promise<"applied" | "stale"> {
    if (change.station === undefined) return await this.remove(change.deletedId);

    const { station, version } = change;
    const _id = new mongoose.Types.ObjectId(station.id);
    if (await StationTombstone.exists({ _id })) return "stale";
    const before = await Station.findById(_id).select("blocked reviewedAt syncVersion").lean<Copy & { syncVersion?: number }>();
    if (before?.syncVersion !== undefined && before.syncVersion >= version) return "stale";

    const set: Record<string, unknown> = {
      ownerId: new mongoose.Types.ObjectId(station.ownerId),
      code: station.code,
      name: station.name,
      address: station.address,
      latitude: station.latitude,
      longitude: station.longitude,
      connectors: station.connectors,
      status: station.status,
      providerType: station.providerType,
      reviewStatus: station.reviewStatus,
      reviewNote: station.reviewNote,
      blocked: station.blocked,
      blockReason: station.blockReason,
      syncVersion: version,
      createdAt: new Date(station.createdAt),
      updatedAt: new Date(station.updatedAt),
    };
    const unset: Record<string, ""> = {};
    if (station.tariffPaisePerKwh !== undefined) set.tariffPaisePerKwh = station.tariffPaisePerKwh;
    else unset.tariffPaisePerKwh = "";
    if (station.reviewedAt !== undefined) set.reviewedAt = new Date(station.reviewedAt);
    else unset.reviewedAt = "";
    try {
      // The version is in the filter, so of two changes racing here only the newer one is stored.
      const r = await Station.updateOne(
        { _id, $or: [{ syncVersion: { $lt: version } }, { syncVersion: { $exists: false } }] },
        { $set: set, ...(Object.keys(unset).length ? { $unset: unset } : {}) },
        { upsert: true, timestamps: false, runValidators: true },
      );
      if (r.matchedCount === 0 && r.upsertedCount === 0) return "stale";
    } catch (e) {
      // The copy exists with a newer version, so the upsert tried to insert a second one: this change is old.
      if ((e as { code?: number }).code === 11000) return "stale";
      throw e;
    }

    // At most once: if this process stops right here, a repeat of this version is old and tells nobody.
    for (const [title, body] of stationNoticesFor(before, station)) await this._notify(station.ownerId, title, body);
    return "applied";
  }

  private async remove(stationId: string): Promise<"applied"> {
    const _id = new mongoose.Types.ObjectId(stationId);
    // The tombstone first: a change arriving in between then finds it.
    await StationTombstone.updateOne({ _id }, { $setOnInsert: { deletedAt: new Date() } }, { upsert: true });
    await Station.deleteOne({ _id });
    return "applied";
  }
}
