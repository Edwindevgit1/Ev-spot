import { HttpStatus, Injectable } from "@nestjs/common";
import { type Account, UserClient } from "../clients/user/user.client";
import { ERROR_CODES } from "../constants/error-codes";
import { ADMIN_MESSAGES, STATION_MESSAGES } from "../constants/messages";
import { StationNoticesService } from "../station-notices/station-notices.service";
import { AppError } from "../utils/app-error";
import { DEFAULT_TARIFF_PAISE_PER_KWH, type ReviewStatus, type Station } from "./domain/station";
import type { CreateStationDto } from "./dto/create-station.dto";
import type { ReviewStationDto } from "./dto/review-station.dto";
import type { UpdateStationDto } from "./dto/update-station.dto";
import { type StationChange, StationRepository } from "./infrastructure/persistence/station.repository";

/** A station and the account that listed it. */
export interface StationWithOwner {
  station: Station;
  owner: Account | undefined;
}

/** Availability and the price per kWh can change without a new review. Everything else an owner edits goes back to pending. */
const NO_REVIEW_FIELDS = ["status", "tariffPaisePerKwh"];

const notFound = () => new AppError(STATION_MESSAGES.NOT_FOUND, HttpStatus.NOT_FOUND, ERROR_CODES.NOT_FOUND);

/** Comparable form of a field value, so saved and incoming values match even when key order differs. */
const comparable = (key: string, value: unknown): string => {
  if (key === "connectors") {
    return JSON.stringify((value as { type: string; powerKw?: number }[]).map((c) => [c.type, c.powerKw ?? null]));
  }
  return JSON.stringify(value);
};

/** The owner is told about a review or a block (StationNoticesService) after the change is saved. */
@Injectable()
export class StationsService {
  constructor(
    private readonly stationRepository: StationRepository,
    private readonly userClient: UserClient,
    private readonly stationNoticesService: StationNoticesService,
  ) {}

  async listMine(ownerId: string): Promise<Station[]> {
    await this.assertOwner(ownerId);
    return await this.stationRepository.findByOwner(ownerId);
  }

  async addStation(ownerId: string, data: CreateStationDto): Promise<Station> {
    await this.assertApprovedOwner(ownerId);
    const station = await this.stationRepository.create({
      ...data,
      tariffPaisePerKwh: data.tariffPaisePerKwh ?? DEFAULT_TARIFF_PAISE_PER_KWH,
      ownerId,
      reviewStatus: "pending",
      reviewNote: "",
    });
    await this.stationNoticesService.deliver(station);
    return station;
  }

  async updateStation(ownerId: string, stationId: string, data: UpdateStationDto): Promise<Station> {
    await this.assertApprovedOwner(ownerId);
    const current = await this.stationRepository.findOneForOwner(ownerId, stationId);
    if (!current) throw notFound();

    // A rejected application is closed. A fixed one is a new application, not an edit of this one.
    if (current.reviewStatus === "rejected") throw new AppError(STATION_MESSAGES.REJECTED_LOCKED, HttpStatus.CONFLICT, ERROR_CODES.VALIDATION);

    // Saving the same details again does not send the station back for review.
    const detailsChanged = Object.entries(data).some(([key, value]) => {
      if (NO_REVIEW_FIELDS.includes(key) || value === undefined) return false;
      return comparable(key, value) !== comparable(key, (current as unknown as Record<string, unknown>)[key]);
    });
    // While blocked the station shows as suspended, so a status the owner picks is kept for after the unblock.
    const { status, ...details } = data;
    const patch: StationChange = current.blocked ? { ...details } : { ...data };
    if (current.blocked && status !== undefined) patch.statusBeforeBlock = status;
    const toSave = detailsChanged ? { ...patch, reviewStatus: "pending" as const, reviewNote: "" } : patch;

    const station = await this.stationRepository.updateForOwner(ownerId, stationId, toSave);
    if (!station) throw notFound();
    await this.stationNoticesService.deliver(station);
    return station;
  }

  /** Removes one of the owner's stations. A blocked station stays until an admin unblocks it, so the block cannot be dodged. Returns its id. */
  async deleteStation(ownerId: string, stationId: string): Promise<string> {
    await this.assertOwner(ownerId);
    const current = await this.stationRepository.findOneForOwner(ownerId, stationId);
    if (!current) throw notFound();
    const blocked = new AppError(STATION_MESSAGES.DELETE_BLOCKED, HttpStatus.CONFLICT, ERROR_CODES.FORBIDDEN);
    if (current.blocked) throw blocked;
    const deleted = await this.stationRepository.deleteForOwner(ownerId, stationId);
    if (!deleted) {
      // Blocked, or already gone, since it was read above.
      throw (await this.stationRepository.findOneForOwner(ownerId, stationId)) ? blocked : notFound();
    }
    return deleted.id;
  }

  /** Sends a station that needs correction back to the admin queue without changing its details. Rejected stations cannot be resubmitted. */
  async resubmitStation(ownerId: string, stationId: string): Promise<Station> {
    await this.assertApprovedOwner(ownerId);
    const current = await this.stationRepository.findOneForOwner(ownerId, stationId);
    if (!current) throw notFound();
    if (current.reviewStatus === "rejected") throw new AppError(STATION_MESSAGES.REJECTED_LOCKED, HttpStatus.CONFLICT, ERROR_CODES.VALIDATION);
    if (current.reviewStatus !== "needs_correction") throw new AppError(STATION_MESSAGES.RESUBMIT_NOT_ALLOWED, HttpStatus.CONFLICT, ERROR_CODES.VALIDATION);
    const station = await this.stationRepository.updateForOwner(ownerId, stationId, { reviewStatus: "pending", reviewNote: "" });
    if (!station) throw notFound();
    await this.stationNoticesService.deliver(station);
    return station;
  }

  async listForReview(status?: ReviewStatus): Promise<StationWithOwner[]> {
    const stations = await this.stationRepository.findForReview(status);
    const owners = new Map((await this.userClient.accounts(stations.map((s) => s.ownerId))).map((a) => [a.id, a]));
    return stations.map((station) => ({ station, owner: owners.get(station.ownerId) }));
  }

  async getForReview(stationId: string): Promise<StationWithOwner> {
    const station = await this.stationRepository.findById(stationId);
    if (!station) throw notFound();
    return await this.withOwner(station);
  }

  async getOwnerDetail(ownerId: string): Promise<{ owner: Account; stations: Station[] }> {
    // A malformed id is simply not found. It must not reach the user service or the database.
    const owner = /^[a-f\d]{24}$/i.test(ownerId) ? await this.userClient.account(ownerId) : null;
    if (!owner || owner.role !== "owner") throw new AppError(ADMIN_MESSAGES.OWNER_NOT_FOUND, HttpStatus.NOT_FOUND, ERROR_CODES.NOT_FOUND);
    return { owner, stations: await this.stationRepository.findByOwner(ownerId) };
  }

  async setBlocked(stationId: string, blocked: boolean, reason = ""): Promise<StationWithOwner> {
    const current = await this.stationRepository.findById(stationId);
    if (!current) throw notFound();
    // Blocking twice, or unblocking a station that is not blocked, changes nothing and tells no one.
    if (!!current.blocked === blocked) return await this.withOwner(current);

    // Blocking keeps the owner's status aside and shows the station as suspended. Unblocking puts it back.
    const station = blocked
      ? await this.stationRepository.setBlocked(stationId, {
          blocked: true,
          status: "suspended",
          statusBeforeBlock: current.status === "suspended" ? undefined : current.status,
          blockReason: reason.trim(),
        })
      : await this.stationRepository.setBlocked(stationId, { blocked: false, status: current.statusBeforeBlock ?? "available" });
    if (!station) throw notFound();
    await this.stationNoticesService.deliver(station);
    return await this.withOwner(station);
  }

  async reviewStation(stationId: string, data: ReviewStationDto): Promise<StationWithOwner> {
    const note = data.decision === "approved" ? "" : (data.note ?? "").trim();
    const station = await this.stationRepository.setReview(stationId, data.decision, note);
    if (!station) throw notFound();
    await this.stationNoticesService.deliver(station);
    return await this.withOwner(station);
  }

  private async withOwner(station: Station): Promise<StationWithOwner> {
    return { station, owner: (await this.userClient.account(station.ownerId)) ?? undefined };
  }

  private async assertApprovedOwner(ownerId: string): Promise<void> {
    const owner = await this.assertOwner(ownerId);
    if (owner.ownerStatus !== "approved") throw new AppError(STATION_MESSAGES.OWNER_NOT_APPROVED, HttpStatus.FORBIDDEN, ERROR_CODES.FORBIDDEN);
  }

  /** Only accounts with the owner role can have stations. Anyone else gets the same 403. */
  private async assertOwner(ownerId: string): Promise<Account> {
    const owner = await this.userClient.account(ownerId);
    if (!owner || owner.role !== "owner") throw new AppError(STATION_MESSAGES.OWNER_ONLY, HttpStatus.FORBIDDEN, ERROR_CODES.FORBIDDEN);
    return owner;
  }
}
