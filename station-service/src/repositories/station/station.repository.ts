import mongoose, { type UpdateQuery } from "mongoose";
import type { IBlockChange, IStationRepository } from "@/interfaces/repository/IStationRepository";
import { formatStationCode, type IStation, type ReviewStatus, Station, StationCounter } from "@/models/station/station.model";

/** Every change also adds 1 to syncVersion, in the same update. */
const changed = (update: UpdateQuery<IStation>): UpdateQuery<IStation> => ({ ...update, $inc: { syncVersion: 1 } });
const valid = (id: string): boolean => mongoose.isValidObjectId(id);
const live = { deletedAt: { $exists: false } };

// This file only talks to MongoDB. Business rules live in the service layer.
export class StationRepository implements IStationRepository {
  async findByOwner(ownerId: string): Promise<IStation[]> {
    return await Station.find({ ownerId, ...live }).sort({ createdAt: -1 });
  }

  async findOneForOwner(ownerId: string, stationId: string): Promise<IStation | null> {
    return valid(stationId) ? await Station.findOne({ _id: stationId, ownerId, ...live }) : null;
  }

  async findById(stationId: string): Promise<IStation | null> {
    return valid(stationId) ? await Station.findOne({ _id: stationId, ...live }) : null;
  }

  async findForReview(status?: ReviewStatus): Promise<IStation[]> {
    return await Station.find({ ...(status ? { reviewStatus: status } : {}), ...live }).sort({ createdAt: 1 });
  }

  /** Takes the next number from the counter, so two stations saved at once never get the same code. */
  private async nextCode(): Promise<string> {
    const counter = await StationCounter.findOneAndUpdate({ _id: "station" }, { $inc: { seq: 1 } }, { upsert: true, returnDocument: "after" });
    return formatStationCode(counter!.seq);
  }

  async create(data: Partial<IStation>): Promise<IStation> {
    return await Station.create({ ...data, code: await this.nextCode() });
  }

  async updateForOwner(ownerId: string, stationId: string, data: Partial<IStation>): Promise<IStation | null> {
    if (!valid(stationId)) return null;
    return await Station.findOneAndUpdate({ _id: stationId, ownerId, ...live }, changed({ $set: data }), { returnDocument: "after", runValidators: true });
  }

  async deleteForOwner(ownerId: string, stationId: string): Promise<IStation | null> {
    if (!valid(stationId)) return null;
    // Blocked is in the filter, so a block that lands just before the delete still holds.
    return await Station.findOneAndUpdate({ _id: stationId, ownerId, blocked: { $ne: true }, ...live }, changed({ $set: { deletedAt: new Date() } }), { returnDocument: "after" });
  }

  async setReview(stationId: string, reviewStatus: ReviewStatus, reviewNote: string): Promise<IStation | null> {
    if (!valid(stationId)) return null;
    const at = new Date();
    return await Station.findOneAndUpdate(
      { _id: stationId, ...live },
      changed({ $set: { reviewStatus, reviewNote, reviewedAt: at }, $push: { reviewHistory: { decision: reviewStatus, note: reviewNote, reviewedAt: at } } }),
      { returnDocument: "after" },
    );
  }

  async setBlocked(stationId: string, change: IBlockChange): Promise<IStation | null> {
    if (!valid(stationId)) return null;
    // Unset values are cleared, so unblocking leaves no stale reason or status behind.
    const set = { blocked: change.blocked, status: change.status, statusBeforeBlock: change.statusBeforeBlock ?? null, blockReason: change.blockReason ?? "" };
    return await Station.findOneAndUpdate({ _id: stationId, ...live }, changed({ $set: set }), { returnDocument: "after" });
  }

  async findUnsynced(limit: number): Promise<IStation[]> {
    return await Station.find({ $expr: { $lt: ["$syncedVersion", "$syncVersion"] } })
      .sort({ updatedAt: 1 })
      .limit(limit);
  }

  async markSynced(stationId: string, version: number): Promise<void> {
    await Station.updateOne({ _id: stationId, syncedVersion: { $lt: version } }, { $set: { syncedVersion: version } }, { timestamps: false });
  }

  async purge(stationId: string): Promise<void> {
    await Station.deleteOne({ _id: stationId, deletedAt: { $exists: true } });
  }
}
