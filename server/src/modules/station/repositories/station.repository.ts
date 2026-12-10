import mongoose from "mongoose";
import { formatStationCode, Station, StationCounter, type ConnectorType, type IStation, type ReviewStatus } from "../models/station.model.js";
import { User } from "../../auth/models/user/user.model.js";
import { liveSubscriptionOwnerIds, ownerHasLiveSubscription } from "../../subscription/services/ownerAccess.js";
import type { IBlockChange, IStationRepository } from "../interfaces/repository/IStationRepository.js";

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
    return (await Station.findById(stationId).populate("ownerId", "name email phone blocked")) as unknown as (IStation & { ownerId: unknown }) | null;
  }

  /** One approved, unblocked station whose owner is not blocked and has a live subscription. Null otherwise. */
  async findApprovedById(stationId: string): Promise<IStation | null> {
    if (!mongoose.isValidObjectId(stationId)) return null;
    const station = await Station.findOne({ _id: stationId, reviewStatus: "approved", blocked: { $ne: true }, status: { $ne: "suspended" } });
    if (!station) return null;
    const ownerBlocked = await User.exists({ _id: station.ownerId, blocked: true });
    return ownerBlocked || !(await ownerHasLiveSubscription(station.ownerId)) ? null : station;
  }

  /** The stations among these ids that a driver can see on the map right now. Ids that are missing or not bookable are left out. */
  async findApprovedByIds(stationIds: string[]): Promise<IStation[]> {
    const ids = stationIds.filter((id) => mongoose.isValidObjectId(id));
    if (ids.length === 0) return [];
    const blockedOwners = await User.distinct("_id", { role: "owner", blocked: true });
    return await Station.find({
      _id: { $in: ids },
      reviewStatus: "approved",
      blocked: { $ne: true },
      status: { $ne: "suspended" },
      ownerId: { $in: await liveSubscriptionOwnerIds(), $nin: blockedOwners },
    });
  }

  /** Approved, unblocked stations (owner not blocked, owner subscribed) that have a connector of this type. Used for a driver's car. */
  async findApprovedWithConnector(type: ConnectorType): Promise<IStation[]> {
    const blockedOwners = await User.distinct("_id", { role: "owner", blocked: true });
    return await Station.find({
      reviewStatus: "approved",
      blocked: { $ne: true },
      status: { $ne: "suspended" },
      ownerId: { $in: await liveSubscriptionOwnerIds(), $nin: blockedOwners },
      "connectors.type": type,
    });
  }

  /**
   * Approved stations inside the box, at most `limit`. A box whose west is east of its east crosses the date line.
   * Stations of a blocked owner, or of an owner without a live subscription, are left out.
   */
  async findApprovedInBox(box: { west: number; south: number; east: number; north: number }, limit: number): Promise<IStation[]> {
    const lng = box.west <= box.east ? { longitude: { $gte: box.west, $lte: box.east } } : { $or: [{ longitude: { $gte: box.west } }, { longitude: { $lte: box.east } }] };
    const blockedOwners = await User.distinct("_id", { role: "owner", blocked: true });
    return await Station.find({
      reviewStatus: "approved",
      blocked: { $ne: true },
      ownerId: { $in: await liveSubscriptionOwnerIds(), $nin: blockedOwners },
      latitude: { $gte: box.south, $lte: box.north },
      ...lng,
    })
      .sort({ createdAt: -1 })
      .limit(limit);
  }

  async findForReview(status?: ReviewStatus): Promise<(IStation & { ownerId: unknown })[]> {
    // Stations saved before reviews existed have no reviewStatus stored. They count as pending.
    const filter: Record<string, unknown> = status === "pending" ? { $or: [{ reviewStatus: "pending" }, { reviewStatus: { $exists: false } }] } : status ? { reviewStatus: status } : {};
    return (await Station.find(filter).sort({ createdAt: 1 }).populate("ownerId", "name email phone blocked")) as unknown as (IStation & { ownerId: unknown })[];
  }

  /** Takes the next number from the counter, so two stations saved at once never get the same code. */
  private async nextCode(): Promise<string> {
    const counter = await StationCounter.findOneAndUpdate({ _id: "station" }, { $inc: { seq: 1 } }, { upsert: true, returnDocument: "after" });
    return formatStationCode(counter.seq);
  }

  async create(data: Partial<IStation>): Promise<IStation> {
    return await Station.create({ ...data, code: await this.nextCode() });
  }

  async updateForOwner(ownerId: string, stationId: string, data: Partial<IStation>): Promise<IStation | null> {
    if (!mongoose.isValidObjectId(stationId)) return null;
    return await Station.findOneAndUpdate({ _id: stationId, ownerId }, { $set: data }, { returnDocument: "after", runValidators: true });
  }

  async deleteForOwner(ownerId: string, stationId: string): Promise<boolean> {
    if (!mongoose.isValidObjectId(stationId)) return false;
    const result = await Station.deleteOne({ _id: stationId, ownerId });
    return result.deletedCount === 1;
  }

  async setReview(stationId: string, reviewStatus: ReviewStatus, reviewNote: string): Promise<IStation | null> {
    if (!mongoose.isValidObjectId(stationId)) return null;
    const at = new Date();
    return await Station.findOneAndUpdate(
      { _id: stationId },
      {
        $set: { reviewStatus, reviewNote, reviewedAt: at },
        $push: { reviewHistory: { decision: reviewStatus, note: reviewNote, reviewedAt: at } },
      },
      { returnDocument: "after" },
    );
  }

  async setBlocked(stationId: string, change: IBlockChange): Promise<IStation | null> {
    if (!mongoose.isValidObjectId(stationId)) return null;
    // Unset values are cleared, so unblocking leaves no stale reason or status behind.
    const set = { blocked: change.blocked, status: change.status, statusBeforeBlock: change.statusBeforeBlock ?? null, blockReason: change.blockReason ?? "" };
    return await Station.findOneAndUpdate({ _id: stationId }, { $set: set }, { returnDocument: "after" });
  }
}
