import { ERROR_CODES } from "../../../shared/constants/errorCodes.js";
import { ADMIN_MESSAGES, STATION_MESSAGES } from "../../../shared/constants/messages.js";
import type { IUser } from "../../auth/models/user/user.model.js";
import { StatusCode } from "../../../shared/constants/statusCode.js";
import { AppError } from "../../../shared/errors/AppError.js";
import type { IUserRepository } from "../../auth/interfaces/repository/IUserRepository.js";
import type { ICreateStationRequestDTO, IReviewStationRequestDTO, IUpdateStationRequestDTO } from "../dtos/station.dto.js";
import type { IStationRepository } from "../interfaces/repository/IStationRepository.js";
import type { IStationService } from "../interfaces/service/IStationService.js";
import { DEFAULT_TARIFF_PAISE_PER_KWH, type IStation, type OwnerStatus, type ReviewStatus } from "../models/station.model.js";

/** Availability and the price per kWh can change without a new review. Everything else an owner edits goes back to pending. */
const NO_REVIEW_FIELDS = ["status", "tariffPaisePerKwh"];

/** Comparable form of a field value, so saved and incoming values match even when key order differs. */
const comparable = (key: string, value: unknown): string => {
  if (key === "connectors") {
    return JSON.stringify((value as { type: string; powerKw?: number }[]).map((c) => [c.type, c.powerKw ?? null]));
  }
  return JSON.stringify(value);
};

export class StationService implements IStationService {
  constructor(
    private _stations: IStationRepository,
    private _users: IUserRepository,
    /** Tells the owner about a review decision (the user module's notifications). Must not throw. */
    private _notify: (userId: string, title: string, body: string) => Promise<void>,
  ) {}

  async listMine(ownerId: string): Promise<IStation[]> {
    await this.assertOwner(ownerId);
    return await this._stations.findByOwner(ownerId);
  }

  async addStation(ownerId: string, data: ICreateStationRequestDTO): Promise<IStation> {
    const owner = await this.assertApprovedOwner(ownerId);
    return await this._stations.create({ ...data, tariffPaisePerKwh: data.tariffPaisePerKwh ?? DEFAULT_TARIFF_PAISE_PER_KWH, ownerId: owner._id, reviewStatus: "pending", reviewNote: "" });
  }

  async updateStation(ownerId: string, stationId: string, data: IUpdateStationRequestDTO): Promise<IStation> {
    await this.assertApprovedOwner(ownerId);
    const current = await this._stations.findOneForOwner(ownerId, stationId);
    if (!current) {
      throw new AppError(STATION_MESSAGES.NOT_FOUND, StatusCode.NOT_FOUND, ERROR_CODES.NOT_FOUND);
    }

    // A rejected application is closed. A fixed one is a new application, not an edit of this one.
    if (current.reviewStatus === "rejected") {
      throw new AppError(STATION_MESSAGES.REJECTED_LOCKED, StatusCode.CONFLICT, ERROR_CODES.VALIDATION);
    }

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
    if (!station) {
      throw new AppError(STATION_MESSAGES.NOT_FOUND, StatusCode.NOT_FOUND, ERROR_CODES.NOT_FOUND);
    }
    return station;
  }

  /** Removes one of the owner's stations. A blocked station stays until an admin unblocks it, so the block cannot be dodged. */
  async deleteStation(ownerId: string, stationId: string): Promise<string> {
    await this.assertOwner(ownerId);
    const current = await this._stations.findOneForOwner(ownerId, stationId);
    if (!current) {
      throw new AppError(STATION_MESSAGES.NOT_FOUND, StatusCode.NOT_FOUND, ERROR_CODES.NOT_FOUND);
    }
    if (current.blocked) {
      throw new AppError(STATION_MESSAGES.DELETE_BLOCKED, StatusCode.CONFLICT, ERROR_CODES.FORBIDDEN);
    }
    const deleted = await this._stations.deleteForOwner(ownerId, stationId);
    if (!deleted) {
      throw new AppError(STATION_MESSAGES.NOT_FOUND, StatusCode.NOT_FOUND, ERROR_CODES.NOT_FOUND);
    }
    return String(current._id);
  }

  /** Sends a station that needs correction back to the admin queue without changing its details. Rejected stations cannot be resubmitted. */
  async resubmitStation(ownerId: string, stationId: string): Promise<IStation> {
    await this.assertApprovedOwner(ownerId);
    const current = await this._stations.findOneForOwner(ownerId, stationId);
    if (!current) {
      throw new AppError(STATION_MESSAGES.NOT_FOUND, StatusCode.NOT_FOUND, ERROR_CODES.NOT_FOUND);
    }
    if (current.reviewStatus === "rejected") {
      throw new AppError(STATION_MESSAGES.REJECTED_LOCKED, StatusCode.CONFLICT, ERROR_CODES.VALIDATION);
    }
    if (current.reviewStatus !== "needs_correction") {
      throw new AppError(STATION_MESSAGES.RESUBMIT_NOT_ALLOWED, StatusCode.CONFLICT, ERROR_CODES.VALIDATION);
    }
    const station = await this._stations.updateForOwner(ownerId, stationId, { reviewStatus: "pending", reviewNote: "" });
    if (!station) {
      throw new AppError(STATION_MESSAGES.NOT_FOUND, StatusCode.NOT_FOUND, ERROR_CODES.NOT_FOUND);
    }
    return station;
  }

  async listForReview(status?: ReviewStatus): Promise<(IStation & { ownerId: unknown })[]> {
    return await this._stations.findForReview(status);
  }

  /** Drivers see only approved stations. The limit keeps one large box from loading the whole table. */
  async listApprovedInBox(box: { west: number; south: number; east: number; north: number }): Promise<IStation[]> {
    return await this._stations.findApprovedInBox(box, 500);
  }

  async getForReview(stationId: string): Promise<IStation & { ownerId: unknown }> {
    const station = await this._stations.findForReviewById(stationId);
    if (!station) {
      throw new AppError(STATION_MESSAGES.NOT_FOUND, StatusCode.NOT_FOUND, ERROR_CODES.NOT_FOUND);
    }
    return station;
  }

  async getOwnerDetail(ownerId: string): Promise<{ owner: IUser; stations: IStation[] }> {
    // A malformed id is simply not found. It must not reach the database as a cast error.
    const owner = /^[a-f\d]{24}$/i.test(ownerId) ? await this._users.findById(ownerId) : null;
    if (!owner || owner.role !== "owner") {
      throw new AppError(ADMIN_MESSAGES.OWNER_NOT_FOUND, StatusCode.NOT_FOUND, ERROR_CODES.NOT_FOUND);
    }
    return { owner, stations: await this._stations.findByOwner(ownerId) };
  }

  async setBlocked(stationId: string, blocked: boolean, reason = ""): Promise<IStation & { ownerId: unknown }> {
    const current = await this._stations.findForReviewById(stationId);
    if (!current) {
      throw new AppError(STATION_MESSAGES.NOT_FOUND, StatusCode.NOT_FOUND, ERROR_CODES.NOT_FOUND);
    }
    // Blocking twice, or unblocking a station that is not blocked, changes nothing and tells no one.
    if (!!current.blocked === blocked) return current;

    // Blocking keeps the owner's status aside and shows the station as suspended. Unblocking puts it back.
    const station = blocked
      ? await this._stations.setBlocked(stationId, {
          blocked: true,
          status: "suspended",
          statusBeforeBlock: current.status === "suspended" ? undefined : current.status,
          blockReason: reason.trim(),
        })
      : await this._stations.setBlocked(stationId, { blocked: false, status: current.statusBeforeBlock ?? "available" });
    if (!station) {
      throw new AppError(STATION_MESSAGES.NOT_FOUND, StatusCode.NOT_FOUND, ERROR_CODES.NOT_FOUND);
    }
    const ownerId = String((current.ownerId as { _id?: unknown })?._id ?? current.ownerId);
    if (blocked) {
      await this._notify(ownerId, STATION_MESSAGES.BLOCKED_TITLE, `${STATION_MESSAGES.BLOCKED_BODY} Reason: ${reason.trim()}`);
    } else {
      await this._notify(ownerId, STATION_MESSAGES.UNBLOCKED_TITLE, STATION_MESSAGES.UNBLOCKED_BODY);
    }
    return await this.getForReview(stationId);
  }

  async reviewStation(stationId: string, data: IReviewStationRequestDTO): Promise<IStation> {
    const note = data.decision === "approved" ? "" : (data.note ?? "").trim();
    const station = await this._stations.setReview(stationId, data.decision, note);
    if (!station) {
      throw new AppError(STATION_MESSAGES.NOT_FOUND, StatusCode.NOT_FOUND, ERROR_CODES.NOT_FOUND);
    }
    const ownerId = station.ownerId.toString();
    if (data.decision === "approved") {
      await this._notify(ownerId, STATION_MESSAGES.REVIEW_APPROVED_TITLE, STATION_MESSAGES.REVIEW_APPROVED_BODY);
    } else if (data.decision === "rejected") {
      await this._notify(ownerId, STATION_MESSAGES.REVIEW_REJECTED_TITLE, STATION_MESSAGES.REVIEW_REJECTED_BODY);
    } else {
      await this._notify(ownerId, STATION_MESSAGES.REVIEW_CORRECTION_TITLE, STATION_MESSAGES.REVIEW_CORRECTION_BODY);
    }
    return station;
  }

  private async assertApprovedOwner(ownerId: string) {
    const owner = await this.assertOwner(ownerId);
    if (owner.ownerStatus !== "approved") {
      throw new AppError(STATION_MESSAGES.OWNER_NOT_APPROVED, StatusCode.FORBIDDEN, ERROR_CODES.FORBIDDEN);
    }
    return owner;
  }

  /** Only accounts with the owner role can have stations. Anyone else gets the same 403. */
  private async assertOwner(ownerId: string) {
    const owner = await this._users.findById(ownerId);
    if (!owner || owner.role !== "owner") {
      throw new AppError(STATION_MESSAGES.OWNER_ONLY, StatusCode.FORBIDDEN, ERROR_CODES.FORBIDDEN);
    }
    return owner;
  }
}
