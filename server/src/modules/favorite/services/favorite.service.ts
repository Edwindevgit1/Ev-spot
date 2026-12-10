import { ERROR_CODES } from "../../../shared/constants/errorCodes.js";
import { FAVORITE_MESSAGES } from "../../../shared/constants/messages.js";
import { StatusCode } from "../../../shared/constants/statusCode.js";
import { AppError } from "../../../shared/errors/AppError.js";
import type { IStation } from "../../station/models/station.model.js";
import type { IFavoriteRepository } from "../interfaces/repository/IFavoriteRepository.js";
import type { IFavoriteList, IFavoriteService } from "../interfaces/service/IFavoriteService.js";

export class FavoriteService implements IFavoriteService {
  constructor(
    private _favorites: IFavoriteRepository,
    /** The stations among these ids a driver can see on the map right now. Supplied by the composition root. */
    private _bookableStations: (stationIds: string[]) => Promise<IStation[]>,
  ) {}

  async list(userId: string): Promise<IFavoriteList> {
    const stationIds = await this._favorites.listStationIds(userId);
    const found = await this._bookableStations(stationIds);
    // Keep the driver's order. A station that is no longer bookable stays saved but is not listed.
    const byId = new Map(found.map((s) => [s._id.toString(), s]));
    const stations = stationIds.map((id) => byId.get(id)).filter((s): s is IStation => s !== undefined);
    return { stationIds, stations };
  }

  async add(userId: string, stationId: string): Promise<void> {
    // A driver can only save a station they could see on the map, so an unapproved or unknown id is refused.
    if ((await this._bookableStations([stationId])).length === 0) {
      throw new AppError(FAVORITE_MESSAGES.STATION_NOT_FOUND, StatusCode.NOT_FOUND, ERROR_CODES.NOT_FOUND);
    }
    await this._favorites.add(userId, stationId);
  }

  async remove(userId: string, stationId: string): Promise<void> {
    await this._favorites.remove(userId, stationId);
  }
}
