import { Injectable } from "@nestjs/common";
import { WalkInRepository } from "../../walk-in.repository";
import type { ObjectId } from "bson";
import { CustomerDirectoryService } from "../../../../../clients/user/customer-directory.service";
import type { Collection } from "../../../../../database/collection";
import { InjectCollection } from "../../../../../database/collections.module";
import { isId } from "../../../../../utils/object-id";
import type { IWalkIn, WalkInStatus } from "../../../../domain/walk-in";
import { walkInEntity } from "../entities/walk-in.entity";

@Injectable()
export class WalkInRelationalRepository implements WalkInRepository {
  constructor(
    @InjectCollection(walkInEntity) private readonly walkIns: Collection<IWalkIn>,
    /** For the driver's name and contact details, which the owner sees beside a walk-in. */
    private readonly customerDirectoryService: CustomerDirectoryService,
  ) {}

  async create(data: Partial<IWalkIn>): Promise<IWalkIn> {
    return await this.walkIns.create(data);
  }

  async findByRequestKey(userId: string, clientRequestId: string): Promise<IWalkIn | null> {
    return await this.walkIns.findOne({ userId, clientRequestId });
  }

  async listByUser(userId: string): Promise<IWalkIn[]> {
    return await this.walkIns.find({ userId }).sort({ requestedAt: -1 }).limit(20);
  }

  async findOwnedByUser(userId: string, id: string): Promise<IWalkIn | null> {
    if (!isId(id)) return null;
    return await this.walkIns.findOne({ _id: id, userId });
  }

  async occupyingAtStations(stationIds: ObjectId[]): Promise<Pick<IWalkIn, "stationId" | "chargerIndex" | "status">[]> {
    if (stationIds.length === 0) return [];
    return await this.walkIns.find({ stationId: { $in: stationIds }, occupiesCharger: true }, { stationId: 1, chargerIndex: 1, status: 1 }).lean();
  }

  async findOccupying(): Promise<IWalkIn[]> {
    return await this.walkIns.find({ occupiesCharger: true });
  }

  async findOccupyingCharger(stationId: ObjectId, chargerIndex: number): Promise<IWalkIn | null> {
    return await this.walkIns.findOne({ stationId, chargerIndex, occupiesCharger: true });
  }

  async markStopNotice(id: ObjectId | string, now: Date): Promise<boolean> {
    const res = await this.walkIns.updateOne({ _id: id, occupiesCharger: true, stopNoticeAt: null }, { $set: { stopNoticeAt: now } });
    return res.modifiedCount === 1;
  }

  async findWaiting(): Promise<IWalkIn[]> {
    return await this.walkIns.find({ status: { $in: ["requested", "accepted"] } });
  }

  async findRequestedAtStations(stationIds: ObjectId[]): Promise<Pick<IWalkIn, "_id" | "stationId" | "carConnectorType" | "requestedAt">[]> {
    if (stationIds.length === 0) return [];
    return await this.walkIns.find({ stationId: { $in: stationIds }, status: "requested" }, { stationId: 1, carConnectorType: 1, requestedAt: 1 }).lean();
  }

  async listForStations(stationIds: ObjectId[]): Promise<IWalkIn[]> {
    if (stationIds.length === 0) return [];
    return await this.walkIns
      .find({ stationId: { $in: stationIds } })
      .sort({ requestedAt: -1 })
      .limit(200);
  }

  async findForStations(id: string, stationIds: ObjectId[]): Promise<IWalkIn | null> {
    if (!isId(id)) return null;
    // With the driver's account beside it, so the owner sees their name, phone and email.
    return await this.customerDirectoryService.withCustomer(await this.walkIns.findOne({ _id: id, stationId: { $in: stationIds } }));
  }

  async findById(id: string): Promise<IWalkIn | null> {
    return await this.walkIns.findById(id);
  }

  async findChargingOn(stationId: string, chargerIndex: number): Promise<IWalkIn | null> {
    return await this.walkIns.findOne({ stationId, chargerIndex, status: "charging" }).sort({ startedAt: -1 });
  }

  async transition(id: ObjectId | string, from: WalkInStatus[], set: Record<string, unknown>): Promise<IWalkIn | null> {
    return await this.walkIns.findOneAndUpdate({ _id: id, status: { $in: from } }, { $set: set }, { returnDocument: "after" });
  }
}
