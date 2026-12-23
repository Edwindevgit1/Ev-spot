import mongoose from "mongoose";
import { Station, type ConnectorType, type IStation } from "../models/station.model.js";
import { User } from "../../auth/models/user/user.model.js";
import type { IOwnerAccess } from "../../subscriptionLink/ownerAccess.js";
import type { IStationRepository } from "../interfaces/repository/IStationRepository.js";

export class StationRepository implements IStationRepository {
  /** The payment service knows which owners have a live plan. */
  constructor(private _access: IOwnerAccess) {}

  async findByOwner(ownerId: string): Promise<IStation[]> {
    return await Station.find({ ownerId }).sort({ createdAt: -1 });
  }

  /** One approved, unblocked station whose owner is not blocked and has a live subscription. Null otherwise. */
  async findApprovedById(stationId: string): Promise<IStation | null> {
    if (!mongoose.isValidObjectId(stationId)) return null;
    const station = await Station.findOne({ _id: stationId, reviewStatus: "approved", blocked: { $ne: true }, status: { $ne: "suspended" } });
    if (!station) return null;
    const ownerBlocked = await User.exists({ _id: station.ownerId, blocked: true });
    return ownerBlocked || !(await this._access.isLive(station.ownerId.toString())) ? null : station;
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
      ownerId: { $in: await this._access.liveOwnerIds(), $nin: blockedOwners },
    });
  }

  /** Approved, unblocked stations (owner not blocked, owner subscribed) that have a connector of this type. Used for a driver's car. */
  async findApprovedWithConnector(type: ConnectorType): Promise<IStation[]> {
    const blockedOwners = await User.distinct("_id", { role: "owner", blocked: true });
    return await Station.find({
      reviewStatus: "approved",
      blocked: { $ne: true },
      status: { $ne: "suspended" },
      ownerId: { $in: await this._access.liveOwnerIds(), $nin: blockedOwners },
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
      ownerId: { $in: await this._access.liveOwnerIds(), $nin: blockedOwners },
      latitude: { $gte: box.south, $lte: box.north },
      ...lng,
    })
      .sort({ createdAt: -1 })
      .limit(limit);
  }
}
