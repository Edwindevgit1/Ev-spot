import { ERROR_CODES } from "@/constants/errorCodes";
import { FAVORITE_MESSAGES } from "@/constants/messages";
import { StatusCode } from "@/constants/statusCode";
import { AppError } from "@/errors/AppError";
import type { IFavoriteList, IFavoriteRepository, IFavoriteService } from "@/interfaces/service/favorite/IFavoriteService";
import type { IStation } from "@/models/station/station.model";
import type { StationDirectory } from "@/services/directory/stationDirectory";

export class FavoriteService implements IFavoriteService {
  constructor(
    private _favorites: IFavoriteRepository,
    private _directory: Pick<StationDirectory, "findApprovedByIds">,
  ) {}

  async list(userId: string): Promise<IFavoriteList> {
    const stationIds = await this._favorites.listStationIds(userId);
    const found = await this._directory.findApprovedByIds(stationIds);
    // Keep the driver's order. A station that is no longer bookable stays saved but is not listed.
    const byId = new Map(found.map((s) => [s._id.toString(), s]));
    const stations = stationIds.map((id) => byId.get(id)).filter((s): s is IStation => s !== undefined);
    return { stationIds, stations };
  }

  async add(userId: string, stationId: string): Promise<void> {
    // A driver can only save a station they could see on the map, so an unapproved or unknown id is refused.
    if ((await this._directory.findApprovedByIds([stationId])).length === 0) {
      throw new AppError(FAVORITE_MESSAGES.STATION_NOT_FOUND, StatusCode.NOT_FOUND, ERROR_CODES.NOT_FOUND);
    }
    await this._favorites.add(userId, stationId);
  }

  async remove(userId: string, stationId: string): Promise<void> {
    await this._favorites.remove(userId, stationId);
  }
}
