import { Injectable } from "@nestjs/common";
import { isValidObjectId } from "mongoose";
import type { ConnectorType, Station } from "../stations/domain/station";
import { type Box, type ShownOwners, StationRepository, type StationsOverview } from "../stations/infrastructure/persistence/station.repository";
import { OwnerStanding } from "./owner-standing";

/**
 * Which stations drivers can see and book: approved, not blocked or suspended, their owner not blocked and on a live plan.
 * The map, favorites, nearby chargers and the booking service all ask here, so the rule is in one place.
 */
@Injectable()
export class StationDirectoryService {
  constructor(
    private readonly stationRepository: StationRepository,
    private readonly ownerStanding: OwnerStanding,
  ) {}

  /** Every station of one owner, newest first, whatever its state. */
  async findByOwner(ownerId: string): Promise<Station[]> {
    return await this.stationRepository.findByOwner(ownerId);
  }

  async findApprovedById(stationId: string): Promise<Station | null> {
    const station = await this.stationRepository.findShownById(stationId);
    if (!station) return null;
    return (await this.ownerStanding.isBlocked(station.ownerId)) || !(await this.ownerStanding.isLive(station.ownerId)) ? null : station;
  }

  /** Ids that are missing or not bookable are left out. */
  async findApprovedByIds(stationIds: string[]): Promise<Station[]> {
    const ids = stationIds.filter((id) => isValidObjectId(id));
    if (ids.length === 0) return [];
    return await this.stationRepository.findShownByIds(ids, await this.shownOwners());
  }

  /** Stations with a connector of this type. Used for a driver's car. */
  async findApprovedWithConnector(type: ConnectorType): Promise<Station[]> {
    return await this.stationRepository.findShownWithConnector(type, await this.shownOwners());
  }

  /** Stations inside the box, at most `limit`. A box whose west is east of its east crosses the date line. */
  async findApprovedInBox(box: Box, limit: number): Promise<Station[]> {
    return await this.stationRepository.findShownInBox(box, await this.shownOwners(), limit);
  }

  /** What the admin dashboard shows of stations. */
  async overview(limit: number): Promise<StationsOverview> {
    return await this.stationRepository.overview(limit);
  }

  private async shownOwners(): Promise<ShownOwners> {
    const [live, blocked] = await Promise.all([this.ownerStanding.liveOwnerIds(), this.ownerStanding.blockedOwnerIds()]);
    return { live, blocked };
  }
}
