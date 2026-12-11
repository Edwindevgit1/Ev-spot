import type { Request, Response } from "express";
import { ERROR_CODES } from "../../../shared/constants/errorCodes.js";
import { COMMON_MESSAGES } from "../../../shared/constants/messages.js";
import { StatusCode } from "../../../shared/constants/statusCode.js";
import { catchAsync } from "../../../shared/utils/catchAsync.js";
import { ResponseHelper } from "../../../shared/utils/ResponseHelper.js";
import type { IReadinessService } from "../interfaces/IReadinessService.js";

export class HealthController {
  constructor(private _readiness: IReadinessService) {}

  /** Liveness: answers as long as the process can serve HTTP. */
  live = (_req: Request, res: Response): void => {
    ResponseHelper.success(res, StatusCode.OK, COMMON_MESSAGES.LIVE, { service: "ev-spot-agent", status: "ok" });
  };

  /** Readiness: 200 when every dependency is up, 503 (with each dependency's state) when one is not. */
  ready = catchAsync(async (_req: Request, res: Response): Promise<void> => {
    const report = await this._readiness.check();
    if (report.ready) {
      ResponseHelper.success(res, StatusCode.OK, COMMON_MESSAGES.READY, { status: "ready", checks: report.checks });
      return;
    }
    ResponseHelper.error(res, StatusCode.SERVICE_UNAVAILABLE, COMMON_MESSAGES.NOT_READY, ERROR_CODES.NOT_READY, undefined, { status: "not_ready", checks: report.checks });
  });
}
