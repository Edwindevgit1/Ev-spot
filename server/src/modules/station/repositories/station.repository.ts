import mongoose from "mongoose";
import { Station, type IStation, type ReviewStatus } from "../models/station.model.js";
import type { IStationRepository } from "../interfaces/repository/IStationRepository.js";

export class StationRepository implements IStationRepository {
  async findByOwner(ownerId: string): Promise<IStation[]> {
    return await Station.find({ ownerId }).sort({ createdAt: -1 });
  }

  /** Oldest first, so the admin works through the queue in order. Owner name and email are populated. */
  async findOneForOwner(ownerId: string, stationId: string): Promise<IStation | null> {
    if (!mongoose.isValidObjectId(stationId)) return null;
    return await Station.findOne({ _id: stationId, ownerId });
  }

  async findForReviewById(stationId: string): Promise<(IStation & { ownerId: unknown }) | null> {
    if (!mongoose.isValidObjectId(stationId)) return null;
    return (await Station.findById(stationId).populate("ownerId", "name email phone")) as unknown as (IStation & { ownerId: unknown }) | null;
  }

  /** Approved stations inside the box, at most `limit`. A box whose west is east of its east crosses the date line. */
  async findApprovedInBox(box: { west: number; south: number; east: number; north: number }, limit: number): Promise<IStation[]> {
    const lng = box.west <= box.east
      ? { longitude: { $gte: box.west, $lte: box.east } }
      : { $or: [{ longitude: { $gte: box.west } }, { longitude: { $lte: box.east } }] };
    return await Station.find({ reviewStatus: "approved", latitude: { $gte: box.south, $lte: box.north }, ...lng })
      .sort({ createdAt: -1 })
      .limit(limit);
  }

  async findForReview(status?: ReviewStatus): Promise<(IStation & { ownerId: unknown })[]> {
    // Stations saved before reviews existed have no reviewStatus stored. They count as pending.
    const filter: Record<string, unknown> =
      status === "pending"
        ? { $or: [{ reviewStatus: "pending" }, { reviewStatus: { $exists: false } }] }
        : status
          ? { reviewStatus: status }
          : {};
    return (await Station.find(filter).sort({ createdAt: 1 }).populate("ownerId", "name email phone")) as unknown as (IStation & { ownerId: unknown })[];
  }

  async create(data: Partial<IStation>): Promise<IStation> {
    return await Station.create(data);
  }

  async updateForOwner(ownerId: string, stationId: string, data: Partial<IStation>): Promise<IStation | null> {
    if (!mongoose.isValidObjectId(stationId)) return null;
    return await Station.findOneAndUpdate({ _id: stationId, ownerId }, { $set: data }, { returnDocument: "after", runValidators: true });
  }

  async setReview(stationId: string, reviewStatus: ReviewStatus, reviewNote: string): Promise<IStation | null> {
    if (!mongoose.isValidObjectId(stationId)) return null;
    return await Station.findOneAndUpdate(
      { _id: stationId },
      { $set: { reviewStatus, reviewNote, reviewedAt: new Date() } },
      { returnDocument: "after" },
    );
  }

  async findOwnerId(stationId: string): Promise<string | null> {
    if (!mongoose.isValidObjectId(stationId)) return null;
    const s = await Station.findById(stationId).select("ownerId").lean();
    return s ? String(s.ownerId) : null;
  }
}
