import { ERROR_CODES } from "@/constants/errorCodes";
import { ADMIN_MESSAGES, STATION_MESSAGES } from "@/constants/messages";
import { StatusCode } from "@/constants/statusCode";
import type { ICreateStationRequestDTO, IReviewStationRequestDTO, IUpdateStationRequestDTO } from "@/dtos/station.dto";
import { AppError } from "@/errors/AppError";
import type { IStationRepository } from "@/interfaces/repository/IStationRepository";
import type { IAccount, IUserServiceClient } from "@/interfaces/service/clients/IUserServiceClient";
import type { IStationService, IStationWithOwner } from "@/interfaces/service/station/IStationService";
import { DEFAULT_TARIFF_PAISE_PER_KWH, type IStation, type ReviewStatus } from "@/models/station/station.model";
import type { StationSync } from "@/services/sync/stationSync";

/** Availability and the price per kWh can change without a new review. Everything else an owner edits goes back to pending. */
const NO_REVIEW_FIELDS = ["status", "tariffPaisePerKwh"];

const notFound = () => new AppError(STATION_MESSAGES.NOT_FOUND, StatusCode.NOT_FOUND, ERROR_CODES.NOT_FOUND);

/** Comparable form of a field value, so saved and incoming values match even when key order differs. */
const comparable = (key: string, value: unknown): string => {
  if (key === "connectors") {
    return JSON.stringify((value as { type: string; powerKw?: number }[]).map((c) => [c.type, c.powerKw ?? null]));
  }
  return JSON.stringify(value);
};

/**
 * Every change is saved here first and then sent to the server's copy (StationSync). The server tells the owner about a
 * review or a block when that copy changes.
 */
export class StationService implements IStationService {
  constructor(
    private _stations: IStationRepository,
    private _users: IUserServiceClient,
    private _sync: StationSync,
  ) {}

  async listMine(ownerId: string): Promise<IStation[]> {
    await this.assertOwner(ownerId);
    return await this._stations.findByOwner(ownerId);
  }

  async addStation(ownerId: string, data: ICreateStationRequestDTO): Promise<IStation> {
    await this.assertApprovedOwner(ownerId);
    const station = await this._stations.create({
      ...data,
      tariffPaisePerKwh: data.tariffPaisePerKwh ?? DEFAULT_TARIFF_PAISE_PER_KWH,
      ownerId: ownerId as unknown as IStation["ownerId"],
      reviewStatus: "pending",
      reviewNote: "",
    });
    await this._sync.deliver(station);
    return station;
  }

  async updateStation(ownerId: string, stationId: string, data: IUpdateStationRequestDTO): Promise<IStation> {
    await this.assertApprovedOwner(ownerId);
    const current = await this._stations.findOneForOwner(ownerId, stationId);
    if (!current) throw notFound();

    // A rejected application is closed. A fixed one is a new application, not an edit of this one.
    if (current.reviewStatus === "rejected") throw new AppError(STATION_MESSAGES.REJECTED_LOCKED, StatusCode.CONFLICT, ERROR_CODES.VALIDATION);

    // Saving the same details again does not send the station back for review.
    const detailsChanged = Object.entries(data).some(([key, value]) => {
      if (NO_REVIEW_FIELDS.includes(key) || value === undefined) return false;
      return comparable(key, value) !== comparable(key, (current as unknown as Record<string, unknown>)[key]);
    });
    // While blocked the station shows as suspended, so a status the owner picks is kept for after the unblock.
    const { status, ...details } = data;
    const patch: Partial<IStation> = current.blocked ? { ...details } : { ...data };
    if (current.blocked && status !== undefined) patch.statusBeforeBlock = status;
    const toSave = detailsChanged ? { ...patch, reviewStatus: "pending" as const, reviewNote: "" } : patch;

    const station = await this._stations.updateForOwner(ownerId, stationId, toSave);
    if (!station) throw notFound();
    await this._sync.deliver(station);
    return station;
  }

  /** Removes one of the owner's stations. A blocked station stays until an admin unblocks it, so the block cannot be dodged. */
  async deleteStation(ownerId: string, stationId: string): Promise<string> {
    await this.assertOwner(ownerId);
    const current = await this._stations.findOneForOwner(ownerId, stationId);
    if (!current) throw notFound();
    const blocked = new AppError(STATION_MESSAGES.DELETE_BLOCKED, StatusCode.CONFLICT, ERROR_CODES.FORBIDDEN);
    if (current.blocked) throw blocked;
    const deleted = await this._stations.deleteForOwner(ownerId, stationId);
    if (!deleted) {
      // Blocked, or already gone, since it was read above.
      throw (await this._stations.findOneForOwner(ownerId, stationId)) ? blocked : notFound();
    }
    await this._sync.deliver(deleted);
    return deleted._id.toString();
  }

  /** Sends a station that needs correction back to the admin queue without changing its details. Rejected stations cannot be resubmitted. */
  async resubmitStation(ownerId: string, stationId: string): Promise<IStation> {
    await this.assertApprovedOwner(ownerId);
    const current = await this._stations.findOneForOwner(ownerId, stationId);
    if (!current) throw notFound();
    if (current.reviewStatus === "rejected") throw new AppError(STATION_MESSAGES.REJECTED_LOCKED, StatusCode.CONFLICT, ERROR_CODES.VALIDATION);
    if (current.reviewStatus !== "needs_correction") throw new AppError(STATION_MESSAGES.RESUBMIT_NOT_ALLOWED, StatusCode.CONFLICT, ERROR_CODES.VALIDATION);
    const station = await this._stations.updateForOwner(ownerId, stationId, { reviewStatus: "pending", reviewNote: "" });
    if (!station) throw notFound();
    await this._sync.deliver(station);
    return station;
  }

  async listForReview(status?: ReviewStatus): Promise<IStationWithOwner[]> {
    const stations = await this._stations.findForReview(status);
    const owners = new Map((await this._users.accounts(stations.map((s) => s.ownerId.toString()))).map((a) => [a.id, a]));
    return stations.map((station) => ({ station, owner: owners.get(station.ownerId.toString()) }));
  }

  async getForReview(stationId: string): Promise<IStationWithOwner> {
    const station = await this._stations.findById(stationId);
    if (!station) throw notFound();
    return await this.withOwner(station);
  }

  async getOwnerDetail(ownerId: string): Promise<{ owner: IAccount; stations: IStation[] }> {
    // A malformed id is simply not found. It must not reach the user service or the database.
    const owner = /^[a-f\d]{24}$/i.test(ownerId) ? await this._users.account(ownerId) : null;
    if (!owner || owner.role !== "owner") throw new AppError(ADMIN_MESSAGES.OWNER_NOT_FOUND, StatusCode.NOT_FOUND, ERROR_CODES.NOT_FOUND);
    return { owner, stations: await this._stations.findByOwner(ownerId) };
  }

  async setBlocked(stationId: string, blocked: boolean, reason = ""): Promise<IStationWithOwner> {
    const current = await this._stations.findById(stationId);
    if (!current) throw notFound();
    // Blocking twice, or unblocking a station that is not blocked, changes nothing and tells no one.
    if (!!current.blocked === blocked) return await this.withOwner(current);

    // Blocking keeps the owner's status aside and shows the station as suspended. Unblocking puts it back.
    const station = blocked
      ? await this._stations.setBlocked(stationId, {
          blocked: true,
          status: "suspended",
          statusBeforeBlock: current.status === "suspended" ? undefined : current.status,
          blockReason: reason.trim(),
        })
      : await this._stations.setBlocked(stationId, { blocked: false, status: current.statusBeforeBlock ?? "available" });
    if (!station) throw notFound();
    await this._sync.deliver(station);
    return await this.withOwner(station);
  }

  async reviewStation(stationId: string, data: IReviewStationRequestDTO): Promise<IStationWithOwner> {
    const note = data.decision === "approved" ? "" : (data.note ?? "").trim();
    const station = await this._stations.setReview(stationId, data.decision, note);
    if (!station) throw notFound();
    await this._sync.deliver(station);
    return await this.withOwner(station);
  }

  private async withOwner(station: IStation): Promise<IStationWithOwner> {
    return { station, owner: (await this._users.account(station.ownerId.toString())) ?? undefined };
  }

  private async assertApprovedOwner(ownerId: string): Promise<void> {
    const owner = await this.assertOwner(ownerId);
    if (owner.ownerStatus !== "approved") throw new AppError(STATION_MESSAGES.OWNER_NOT_APPROVED, StatusCode.FORBIDDEN, ERROR_CODES.FORBIDDEN);
  }

  /** Only accounts with the owner role can have stations. Anyone else gets the same 403. */
  private async assertOwner(ownerId: string): Promise<IAccount> {
    const owner = await this._users.account(ownerId);
    if (!owner || owner.role !== "owner") throw new AppError(STATION_MESSAGES.OWNER_ONLY, StatusCode.FORBIDDEN, ERROR_CODES.FORBIDDEN);
    return owner;
  }
}
