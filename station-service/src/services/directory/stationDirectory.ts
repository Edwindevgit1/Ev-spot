/*
 * Which stations drivers can see and book: approved, not blocked or suspended, their owner not blocked and on a live plan.
 * The map, favorites, nearby chargers and the booking service all ask here, so the rule is in one place.
 *
 * Imports are relative: the booking service's tests load this file.
 */
import mongoose from "mongoose";
import { type ConnectorType, type IStation, Station } from "../../models/station/station.model";

/** What the other services know about owners. Ids are hex strings. */
export interface IOwnerStanding {
  /** Never from memory: without an answer it fails, and nothing is booked. */
  isLive(ownerId: string): Promise<boolean>;
  liveOwnerIds(): Promise<string[]>;
  isBlocked(ownerId: string): Promise<boolean>;
  blockedOwnerIds(): Promise<string[]>;
}

export interface IBox {
  west: number;
  south: number;
  east: number;
  north: number;
}

const SHOWN = { reviewStatus: "approved", blocked: { $ne: true } } as const;

export class StationDirectory {
  constructor(private _owners: IOwnerStanding) {}

  /** Every station of one owner, newest first, whatever its state. */
  async findByOwner(ownerId: string): Promise<IStation[]> {
    return await Station.find({ ownerId }).sort({ createdAt: -1 });
  }

  async findApprovedById(stationId: string): Promise<IStation | null> {
    if (!mongoose.isValidObjectId(stationId)) return null;
    const station = await Station.findOne({ _id: stationId, ...SHOWN, status: { $ne: "suspended" } });
    if (!station) return null;
    const ownerId = station.ownerId.toString();
    return (await this._owners.isBlocked(ownerId)) || !(await this._owners.isLive(ownerId)) ? null : station;
  }

  /** Ids that are missing or not bookable are left out. */
  async findApprovedByIds(stationIds: string[]): Promise<IStation[]> {
    const ids = stationIds.filter((id) => mongoose.isValidObjectId(id));
    if (ids.length === 0) return [];
    return await Station.find({ _id: { $in: ids }, ...SHOWN, status: { $ne: "suspended" }, ownerId: await this.shownOwners() });
  }

  /** Stations with a connector of this type. Used for a driver's car. */
  async findApprovedWithConnector(type: ConnectorType): Promise<IStation[]> {
    return await Station.find({ ...SHOWN, status: { $ne: "suspended" }, ownerId: await this.shownOwners(), "connectors.type": type });
  }

  /** Stations inside the box, at most `limit`. A box whose west is east of its east crosses the date line. */
  async findApprovedInBox(box: IBox, limit: number): Promise<IStation[]> {
    const lng = box.west <= box.east ? { longitude: { $gte: box.west, $lte: box.east } } : { $or: [{ longitude: { $gte: box.west } }, { longitude: { $lte: box.east } }] };
    return await Station.find({ ...SHOWN, ownerId: await this.shownOwners(), latitude: { $gte: box.south, $lte: box.north }, ...lng })
      .sort({ createdAt: -1 })
      .limit(limit);
  }

  /** What the admin dashboard shows of stations. */
  async overview(limit: number) {
    const [approved, pending, reviewed] = await Promise.all([
      Station.countDocuments({ reviewStatus: "approved" }),
      // The longest-waiting first.
      Station.find({ reviewStatus: "pending" }, { name: 1, code: 1, ownerId: 1, createdAt: 1, reviewStatus: 1 }).sort({ createdAt: 1 }).limit(limit).lean(),
      Station.find({ reviewedAt: { $ne: null } }, { name: 1, code: 1, ownerId: 1, reviewStatus: 1, reviewedAt: 1 })
        .sort({ reviewedAt: -1 })
        .limit(limit)
        .lean(),
    ]);
    return { approved, pending, reviewed };
  }

  private async shownOwners() {
    const [live, blocked] = await Promise.all([this._owners.liveOwnerIds(), this._owners.blockedOwnerIds()]);
    return { $in: live, $nin: blocked };
  }
}
