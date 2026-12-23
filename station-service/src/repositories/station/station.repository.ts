import mongoose, { type UpdateQuery } from "mongoose";
import type { IBlockChange, IStationRepository } from "@/interfaces/repository/IStationRepository";
import { formatStationCode, type IStation, type ReviewStatus, Station, StationCounter } from "@/models/station/station.model";

/** Every change also adds 1 to syncVersion, in the same update. */
const changed = (update: UpdateQuery<IStation>): UpdateQuery<IStation> => ({ ...update, $inc: { syncVersion: 1 } });
const valid = (id: string): boolean => mongoose.isValidObjectId(id);

// This file only talks to MongoDB. Business rules live in the service layer.
export class StationRepository implements IStationRepository {
  async findByOwner(ownerId: string): Promise<IStation[]> {
    return await Station.find({ ownerId }).sort({ createdAt: -1 });
  }

  async findOneForOwner(ownerId: string, stationId: string): Promise<IStation | null> {
    return valid(stationId) ? await Station.findOne({ _id: stationId, ownerId }) : null;
  }

  async findById(stationId: string): Promise<IStation | null> {
    return valid(stationId) ? await Station.findOne({ _id: stationId }) : null;
  }

  async findForReview(status?: ReviewStatus): Promise<IStation[]> {
    return await Station.find(status ? { reviewStatus: status } : {}).sort({ createdAt: 1 });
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
    return await Station.findOneAndUpdate({ _id: stationId, ownerId }, changed({ $set: data }), { returnDocument: "after", runValidators: true });
  }

  async deleteForOwner(ownerId: string, stationId: string): Promise<IStation | null> {
    if (!valid(stationId)) return null;
    // Blocked is in the filter, so a block that lands just before the delete still holds.
    return await Station.findOneAndDelete({ _id: stationId, ownerId, blocked: { $ne: true } });
  }

  async setReview(stationId: string, reviewStatus: ReviewStatus, reviewNote: string): Promise<IStation | null> {
    if (!valid(stationId)) return null;
    const at = new Date();
    return await Station.findOneAndUpdate(
      { _id: stationId },
      changed({ $set: { reviewStatus, reviewNote, reviewedAt: at }, $push: { reviewHistory: { decision: reviewStatus, note: reviewNote, reviewedAt: at } } }),
      { returnDocument: "after" },
    );
  }

  async setBlocked(stationId: string, change: IBlockChange): Promise<IStation | null> {
    if (!valid(stationId)) return null;
    // Unset values are cleared, so unblocking leaves no stale reason or status behind.
    const set = { blocked: change.blocked, status: change.status, statusBeforeBlock: change.statusBeforeBlock ?? null, blockReason: change.blockReason ?? "" };
    return await Station.findOneAndUpdate({ _id: stationId }, changed({ $set: set }), { returnDocument: "after" });
  }

  async findUnnoticed(limit: number): Promise<IStation[]> {
    return await Station.find({ $expr: { $lt: ["$syncedVersion", "$syncVersion"] } })
      .sort({ updatedAt: 1 })
      .limit(limit);
  }

  /** Records that the owner has been told about this version of the station. An older version than the one told is ignored. */
  async markNoticed(station: IStation): Promise<void> {
    const noticed = { blocked: !!station.blocked, ...(station.reviewedAt ? { reviewedAt: station.reviewedAt } : {}) };
    await Station.updateOne({ _id: station._id, syncedVersion: { $lt: station.syncVersion } }, { $set: { noticed, syncedVersion: station.syncVersion } }, { timestamps: false });
  }
}
