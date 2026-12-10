import type { Request, Response } from "express";
import { FAVORITE_MESSAGES } from "../../../shared/constants/messages.js";
import { StatusCode } from "../../../shared/constants/statusCode.js";
import { catchAsync } from "../../../shared/utils/catchAsync.js";
import { ResponseHelper } from "../../../shared/utils/ResponseHelper.js";
import type { IFavoriteListResponseDTO } from "../dtos/favorite.dto.js";
import type { IFavoriteService } from "../interfaces/service/IFavoriteService.js";
import { toPublicStationDTO } from "../../station/mappers/station.mapper.js";

/** HTTP only. Every route sits behind authenticate and the driver role; each favorite is the signed-in driver's own. */
export class FavoriteController {
  constructor(private _favorites: IFavoriteService) {}

  list = catchAsync(async (req: Request, res: Response): Promise<void> => {
    const { stationIds, stations } = await this._favorites.list(req.user!.userId);
    ResponseHelper.success<IFavoriteListResponseDTO>(res, StatusCode.OK, FAVORITE_MESSAGES.FETCHED, { stationIds, stations: stations.map(toPublicStationDTO) });
  });

  add = catchAsync(async (req: Request, res: Response): Promise<void> => {
    await this._favorites.add(req.user!.userId, String(req.params.stationId));
    ResponseHelper.success<null>(res, StatusCode.OK, FAVORITE_MESSAGES.ADDED, null);
  });

  remove = catchAsync(async (req: Request, res: Response): Promise<void> => {
    await this._favorites.remove(req.user!.userId, String(req.params.stationId));
    ResponseHelper.success<null>(res, StatusCode.OK, FAVORITE_MESSAGES.REMOVED, null);
  });
}
