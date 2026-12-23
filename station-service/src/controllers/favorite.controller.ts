import type { NextResponse } from "next/server";
import { FAVORITE_MESSAGES } from "@/constants/messages";
import { StatusCode } from "@/constants/statusCode";
import type { IPublicStationDTO } from "@/dtos/station.dto";
import type { IHttpRequest } from "@/interfaces/common/IHttpRequest";
import type { IFavoriteService } from "@/interfaces/service/favorite/IFavoriteService";
import { toPublicStationDTO } from "@/mappers/station.mapper";
import { ResponseHelper } from "@/utils/ResponseHelper";

/** HTTP only. Every route needs the driver role; each favorite is the signed-in driver's own. */
export class FavoriteController {
  constructor(private _favorites: IFavoriteService) {}

  list = async (req: IHttpRequest): Promise<NextResponse> => {
    const { stationIds, stations } = await this._favorites.list(req.user!.userId);
    return ResponseHelper.success<{ stationIds: string[]; stations: IPublicStationDTO[] }>(StatusCode.OK, FAVORITE_MESSAGES.FETCHED, { stationIds, stations: stations.map(toPublicStationDTO) });
  };

  add = async (req: IHttpRequest): Promise<NextResponse> => {
    await this._favorites.add(req.user!.userId, req.params.stationId!);
    return ResponseHelper.success<null>(StatusCode.OK, FAVORITE_MESSAGES.ADDED, null);
  };

  remove = async (req: IHttpRequest): Promise<NextResponse> => {
    await this._favorites.remove(req.user!.userId, req.params.stationId!);
    return ResponseHelper.success<null>(StatusCode.OK, FAVORITE_MESSAGES.REMOVED, null);
  };
}
