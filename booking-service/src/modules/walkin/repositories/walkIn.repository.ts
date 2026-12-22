import mongoose, { type Types } from "mongoose";
import type { ICustomerDirectory } from "../../../interfaces/core/sources";
import { withCustomer } from "../../booking/repositories/customers";
import { WalkIn, type IWalkIn, type WalkInStatus } from "../models/walkIn.model";

export class WalkInRepository {
  constructor(private _customers?: ICustomerDirectory) {}

  async create(data: Partial<IWalkIn>): Promise<IWalkIn> {
    return await WalkIn.create(data);
  }

  /** The walk-in this driver requested with this idempotency key, if any (whatever its status now). */
  async findByRequestKey(userId: string, clientRequestId: string): Promise<IWalkIn | null> {
    return await WalkIn.findOne({ userId, clientRequestId });
  }

  /** The driver's most recent walk-ins, newest first. */
  async listByUser(userId: string): Promise<IWalkIn[]> {
    return await WalkIn.find({ userId }).sort({ requestedAt: -1 }).limit(20);
  }

  async findOwnedByUser(userId: string, id: string): Promise<IWalkIn | null> {
    if (!mongoose.isValidObjectId(id)) return null;
    return await WalkIn.findOne({ _id: id, userId });
  }

  /** Walk-ins holding a charger (accepted or charging) at these stations. Read-only; used for charger availability. */
  async occupyingAtStations(stationIds: Types.ObjectId[]): Promise<Pick<IWalkIn, "stationId" | "chargerIndex" | "status">[]> {
    if (stationIds.length === 0) return [];
    return await WalkIn.find({ stationId: { $in: stationIds }, occupiesCharger: true }, { stationId: 1, chargerIndex: 1, status: 1 }).lean();
  }

  /** Walk-ins at the given stations, newest first. */
  async listForStations(stationIds: Types.ObjectId[]): Promise<IWalkIn[]> {
    if (stationIds.length === 0) return [];
    return await WalkIn.find({ stationId: { $in: stationIds } })
      .sort({ requestedAt: -1 })
      .limit(200);
  }

  /** One walk-in, only when it is at one of the given stations. */
  async findForStations(id: string, stationIds: Types.ObjectId[]): Promise<IWalkIn | null> {
    if (!mongoose.isValidObjectId(id)) return null;
    // With the driver's account beside it, so the owner sees their name, phone and email.
    return await withCustomer(await WalkIn.findOne({ _id: id, stationId: { $in: stationIds } }), this._customers);
  }

  async findById(id: string): Promise<IWalkIn | null> {
    return await WalkIn.findById(id);
  }

  /** The walk-in charging on this charger now. */
  async findChargingOn(stationId: string, chargerIndex: number): Promise<IWalkIn | null> {
    return await WalkIn.findOne({ stationId, chargerIndex, status: "charging" }).sort({ startedAt: -1 });
  }

  /**
   * Moves a walk-in to a new state only while it is still in one of the expected states. Null when it is not, so two
   * people acting at once cannot both win.
   */
  async transition(id: Types.ObjectId | string, from: WalkInStatus[], set: Record<string, unknown>): Promise<IWalkIn | null> {
    return await WalkIn.findOneAndUpdate({ _id: id, status: { $in: from } }, { $set: set }, { returnDocument: "after" });
  }
}
