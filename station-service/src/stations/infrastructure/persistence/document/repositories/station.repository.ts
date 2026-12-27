import { Injectable } from "@nestjs/common";
import { InjectModel } from "@nestjs/mongoose";
import { isValidObjectId as valid, type Model, type UpdateQuery } from "mongoose";
import { type ChangeDecisionKind, type ConnectorType, formatStationCode, type PendingChange, REVIEWED_FIELDS, type ReviewStatus, type Station } from "../../../../domain/station";
import type { BlockChange, Box, NewStation, ShownOwners, StationChange, StationRepository, StationsOverview, StationSummary } from "../../station.repository";
import { StationCounterSchemaClass } from "../entities/station-counter.schema";
import { StationSchemaClass } from "../entities/station.schema";
import { StationMapper } from "../mappers/station.mapper";

/** Every change also adds 1 to syncVersion, in the same update. */
const changed = (update: UpdateQuery<StationSchemaClass>): UpdateQuery<StationSchemaClass> => ({ ...update, $inc: { syncVersion: 1 } });
const found = (station: StationSchemaClass | null): Station | null => (station ? StationMapper.toDomain(station) : null);

const SHOWN = { reviewStatus: "approved", blocked: { $ne: true } } as const;
const BOOKABLE = { ...SHOWN, status: { $ne: "suspended" } } as const;
/** A station with an edit waiting for an admin. */
const HAS_CHANGE = { "pendingChange.submittedAt": { $exists: true } } as const;
/** Waiting for an admin: a new or corrected station, or a change to an approved one. */
const AWAITING = { $or: [{ reviewStatus: "pending" as const }, HAS_CHANGE] };
const among = ({ live, blocked }: ShownOwners) => ({ $in: live, $nin: blocked });

type SummaryRow = Pick<StationSchemaClass, "_id" | "name" | "code" | "ownerId" | "reviewStatus"> & Partial<Pick<StationSchemaClass, "createdAt" | "reviewedAt">>;
const summary = ({ _id, name, code, ownerId, reviewStatus, createdAt, reviewedAt }: SummaryRow): StationSummary => ({
  id: _id.toString(),
  name,
  code,
  ownerId: ownerId.toString(),
  reviewStatus,
  ...(createdAt ? { createdAt } : {}),
  ...(reviewedAt ? { reviewedAt } : {}),
});

@Injectable()
export class StationDocumentRepository implements StationRepository {
  constructor(
    @InjectModel(StationSchemaClass.name) private readonly stationModel: Model<StationSchemaClass>,
    @InjectModel(StationCounterSchemaClass.name) private readonly stationCounterModel: Model<StationCounterSchemaClass>,
  ) {}

  async findByOwner(ownerId: string): Promise<Station[]> {
    return (await this.stationModel.find({ ownerId }).sort({ createdAt: -1 })).map(StationMapper.toDomain);
  }

  async findOneForOwner(ownerId: string, stationId: string): Promise<Station | null> {
    return valid(stationId) ? found(await this.stationModel.findOne({ _id: stationId, ownerId })) : null;
  }

  async findById(stationId: string): Promise<Station | null> {
    return valid(stationId) ? found(await this.stationModel.findOne({ _id: stationId })) : null;
  }

  async findForReview(status?: ReviewStatus): Promise<Station[]> {
    const filter = status === "pending" ? AWAITING : status ? { reviewStatus: status } : {};
    return (await this.stationModel.find(filter).sort({ createdAt: 1 })).map(StationMapper.toDomain);
  }

  /** Takes the next number from the counter, so two stations saved at once never get the same code. */
  private async nextCode(): Promise<string> {
    const counter = await this.stationCounterModel.findOneAndUpdate({ _id: "station" }, { $inc: { seq: 1 } }, { upsert: true, returnDocument: "after" });
    return formatStationCode(counter!.seq);
  }

  async create(data: NewStation): Promise<Station> {
    return StationMapper.toDomain(await this.stationModel.create({ ...data, code: await this.nextCode() }));
  }

  async updateForOwner(ownerId: string, stationId: string, data: StationChange): Promise<Station | null> {
    if (!valid(stationId)) return null;
    return found(await this.stationModel.findOneAndUpdate({ _id: stationId, ownerId }, changed({ $set: data }), { returnDocument: "after", runValidators: true }));
  }

  async deleteForOwner(ownerId: string, stationId: string): Promise<Station | null> {
    if (!valid(stationId)) return null;
    // Blocked is in the filter, so a block that lands just before the delete still holds.
    return found(await this.stationModel.findOneAndDelete({ _id: stationId, ownerId, blocked: { $ne: true } }));
  }

  async setReview(stationId: string, reviewStatus: ReviewStatus, reviewNote: string): Promise<Station | null> {
    if (!valid(stationId)) return null;
    const at = new Date();
    return found(
      await this.stationModel.findOneAndUpdate(
        { _id: stationId },
        changed({ $set: { reviewStatus, reviewNote, reviewedAt: at }, $push: { reviewHistory: { decision: reviewStatus, note: reviewNote, reviewedAt: at } } }),
        { returnDocument: "after" },
      ),
    );
  }

  async setBlocked(stationId: string, change: BlockChange): Promise<Station | null> {
    if (!valid(stationId)) return null;
    // Unset values are cleared, so unblocking leaves no stale reason or status behind.
    const set = { blocked: change.blocked, status: change.status, statusBeforeBlock: change.statusBeforeBlock ?? null, blockReason: change.blockReason ?? "" };
    return found(await this.stationModel.findOneAndUpdate({ _id: stationId }, changed({ $set: set }), { returnDocument: "after" }));
  }

  async setPendingChange(ownerId: string, stationId: string, data: StationChange, change: PendingChange | null): Promise<Station | null> {
    if (!valid(stationId)) return null;
    const update: UpdateQuery<StationSchemaClass> = change ? { $set: { ...data, pendingChange: change }, $unset: { changeDecision: 1 } } : { $set: data, $unset: { pendingChange: 1 } };
    return found(await this.stationModel.findOneAndUpdate({ _id: stationId, ownerId }, changed(update), { returnDocument: "after", runValidators: true }));
  }

  async decideChange(stationId: string, submittedAt: Date, decision: ChangeDecisionKind, note: string): Promise<Station | null> {
    if (!valid(stationId)) return null;
    const filter = { _id: stationId, "pendingChange.submittedAt": submittedAt };
    const station = found(await this.stationModel.findOne(filter));
    if (!station?.pendingChange) return null;
    const set: Record<string, unknown> = {};
    if (decision === "approved") for (const key of REVIEWED_FIELDS) if (station.pendingChange[key] !== undefined) set[key] = station.pendingChange[key];
    const at = new Date();
    // The time is in the filter, so a change the owner has replaced meanwhile is never applied.
    return found(
      await this.stationModel.findOneAndUpdate(
        filter,
        changed({
          $set: { ...set, changeDecision: { decision, note, decidedAt: at } },
          $unset: { pendingChange: 1 },
          $push: { reviewHistory: { decision, note, reviewedAt: at, change: true } },
        }),
        { returnDocument: "after", runValidators: true },
      ),
    );
  }

  async findShownById(stationId: string): Promise<Station | null> {
    return valid(stationId) ? found(await this.stationModel.findOne({ _id: stationId, ...BOOKABLE })) : null;
  }

  async findShownByIds(stationIds: string[], owners: ShownOwners): Promise<Station[]> {
    return (await this.stationModel.find({ _id: { $in: stationIds.filter((id) => valid(id)) }, ...BOOKABLE, ownerId: among(owners) })).map(StationMapper.toDomain);
  }

  async findShownWithConnector(type: ConnectorType, owners: ShownOwners): Promise<Station[]> {
    return (await this.stationModel.find({ ...BOOKABLE, ownerId: among(owners), "connectors.type": type })).map(StationMapper.toDomain);
  }

  async findShownInBox({ west, south, east, north }: Box, owners: ShownOwners, limit: number): Promise<Station[]> {
    const lng = west <= east ? { longitude: { $gte: west, $lte: east } } : { $or: [{ longitude: { $gte: west } }, { longitude: { $lte: east } }] };
    const stations = await this.stationModel
      .find({ ...SHOWN, ownerId: among(owners), latitude: { $gte: south, $lte: north }, ...lng })
      .sort({ createdAt: -1 })
      .limit(limit);
    return stations.map(StationMapper.toDomain);
  }

  async overview(limit: number): Promise<StationsOverview> {
    const [approved, pending, reviewed] = await Promise.all([
      this.stationModel.countDocuments({ reviewStatus: "approved" }),
      this.stationModel.find(AWAITING, { name: 1, code: 1, ownerId: 1, createdAt: 1, reviewStatus: 1 }).sort({ createdAt: 1 }).limit(limit).lean(),
      this.stationModel
        .find({ reviewedAt: { $ne: null } }, { name: 1, code: 1, ownerId: 1, reviewStatus: 1, reviewedAt: 1 })
        .sort({ reviewedAt: -1 })
        .limit(limit)
        .lean(),
    ]);
    return { approved, pending: pending.map((row) => summary({ ...row, reviewStatus: "pending" })), reviewed: reviewed.map(summary) };
  }

  async findUnnoticed(limit: number): Promise<Station[]> {
    const waiting = await this.stationModel
      .find({ $expr: { $lt: ["$syncedVersion", "$syncVersion"] } })
      .sort({ updatedAt: 1 })
      .limit(limit);
    return waiting.map(StationMapper.toDomain);
  }

  async markNoticed(station: Station): Promise<void> {
    const noticed = {
      blocked: !!station.blocked,
      ...(station.reviewedAt ? { reviewedAt: station.reviewedAt } : {}),
      ...(station.changeDecision ? { changeDecidedAt: station.changeDecision.decidedAt } : {}),
    };
    await this.stationModel.updateOne({ _id: station.id, syncedVersion: { $lt: station.syncVersion } }, { $set: { noticed, syncedVersion: station.syncVersion } }, { timestamps: false });
  }
}
