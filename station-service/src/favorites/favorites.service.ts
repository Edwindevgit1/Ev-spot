import { HttpStatus, Injectable } from "@nestjs/common";
import { ERROR_CODES } from "../constants/error-codes";
import { FAVORITE_MESSAGES } from "../constants/messages";
import { StationDirectoryService } from "../directory/station-directory.service";
import type { Station } from "../stations/domain/station";
import { AppError } from "../utils/app-error";
import { FavoriteStationRepository } from "./infrastructure/persistence/favorite-station.repository";

export interface FavoriteList {
  /** Every saved station's id, newest first. */
  stationIds: string[];
  /** The saved stations that are bookable now, in the same order. */
  stations: Station[];
}

@Injectable()
export class FavoritesService {
  constructor(
    private readonly favoriteStationRepository: FavoriteStationRepository,
    private readonly stationDirectoryService: StationDirectoryService,
  ) {}

  async list(userId: string): Promise<FavoriteList> {
    const stationIds = await this.favoriteStationRepository.listStationIds(userId);
    const found = await this.stationDirectoryService.findApprovedByIds(stationIds);
    // Keep the driver's order. A station that is no longer bookable stays saved but is not listed.
    const byId = new Map(found.map((s) => [s.id, s]));
    const stations = stationIds.map((id) => byId.get(id)).filter((s): s is Station => s !== undefined);
    return { stationIds, stations };
  }

  async add(userId: string, stationId: string): Promise<void> {
    // A driver can only save a station they could see on the map, so an unapproved or unknown id is refused.
    if ((await this.stationDirectoryService.findApprovedByIds([stationId])).length === 0) {
      throw new AppError(FAVORITE_MESSAGES.STATION_NOT_FOUND, HttpStatus.NOT_FOUND, ERROR_CODES.NOT_FOUND);
    }
    await this.favoriteStationRepository.add(userId, stationId);
  }

  async remove(userId: string, stationId: string): Promise<void> {
    await this.favoriteStationRepository.remove(userId, stationId);
  }
}
