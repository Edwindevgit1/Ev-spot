import type { Request, Response } from "express";
import { STATION_MESSAGES } from "../../../shared/constants/messages.js";
import { StatusCode } from "../../../shared/constants/statusCode.js";
import { catchAsync } from "../../../shared/utils/catchAsync.js";
import { ResponseHelper } from "../../../shared/utils/ResponseHelper.js";
import type { IStationSyncRequestDTO } from "../dtos/station.dto.js";
import type { IStationSyncService } from "../interfaces/service/IStationSyncService.js";

/** What the station service tells this server about stations. Guarded by the internal service key, not by a session. */
export class StationEventsController {
  constructor(private _sync: IStationSyncService) {}

  /** 200 also for an old version: it is already superseded here, so the station service may stop sending it. */
  sync = catchAsync(async (req: Request, res: Response): Promise<void> => {
    const outcome = await this._sync.apply(req.body as IStationSyncRequestDTO);
    ResponseHelper.success(res, StatusCode.OK, outcome === "applied" ? STATION_MESSAGES.SYNCED : STATION_MESSAGES.SYNC_STALE, { outcome });
  });
}
