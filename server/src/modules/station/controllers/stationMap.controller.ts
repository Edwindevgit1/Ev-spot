import type { Request, Response } from "express";
import { STATION_MESSAGES } from "../../../shared/constants/messages.js";
import { StatusCode } from "../../../shared/constants/statusCode.js";
import { catchAsync } from "../../../shared/utils/catchAsync.js";
import { ResponseHelper } from "../../../shared/utils/ResponseHelper.js";
import type { IPublicStationDTO } from "../dtos/station.dto.js";
import type { IStationMapService } from "../interfaces/service/IStationMapService.js";
import { toPublicStationDTO } from "../mappers/station.mapper.js";
import { parseBbox } from "../validations/station.validations.js";

export class StationMapController {
  constructor(private _stations: IStationMapService) {}

  /** Public map: approved stations in ?bbox. Signed-in only, like the rest of the map. */
  listApprovedInBox = catchAsync(async (req: Request, res: Response): Promise<void> => {
    const stations = await this._stations.listApprovedInBox(parseBbox(req.query));
    ResponseHelper.success<IPublicStationDTO[]>(res, StatusCode.OK, STATION_MESSAGES.FETCHED, stations.map(toPublicStationDTO));
  });
}
