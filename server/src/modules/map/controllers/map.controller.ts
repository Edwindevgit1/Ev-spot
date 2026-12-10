import type { Request, Response } from "express";
import { MAP_MESSAGES } from "../../../shared/constants/messages.js";
import { StatusCode } from "../../../shared/constants/statusCode.js";
import { catchAsync } from "../../../shared/utils/catchAsync.js";
import { ResponseHelper } from "../../../shared/utils/ResponseHelper.js";
import type { IRouteResponseDTO } from "../dtos/map.dto.js";
import type { IRoutingService } from "../interfaces/IRoutingService.js";
import { parseRouteQuery } from "../validations/map.validations.js";

export class MapController {
  constructor(private _routing: IRoutingService) {}

  getRoute = catchAsync(async (req: Request, res: Response): Promise<void> => {
    const { from, to, mode } = parseRouteQuery(req.query);
    const route = await this._routing.getRoute(from, to, mode);
    ResponseHelper.success<IRouteResponseDTO>(res, StatusCode.OK, MAP_MESSAGES.ROUTE_FOUND, route);
  });
}
