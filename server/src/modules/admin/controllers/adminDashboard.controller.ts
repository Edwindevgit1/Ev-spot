import type { Request, Response } from "express";
import { ADMIN_MESSAGES } from "../../../shared/constants/messages.js";
import { StatusCode } from "../../../shared/constants/statusCode.js";
import { catchAsync } from "../../../shared/utils/catchAsync.js";
import { ResponseHelper } from "../../../shared/utils/ResponseHelper.js";
import type { IAdminDashboardDTO } from "../dtos/adminDashboard.dto.js";
import type { IAdminDashboardService } from "../interfaces/service/IAdminDashboardService.js";

export class AdminDashboardController {
  constructor(private _dashboard: IAdminDashboardService) {}

  overview = catchAsync(async (_req: Request, res: Response): Promise<void> => {
    ResponseHelper.success<IAdminDashboardDTO>(res, StatusCode.OK, ADMIN_MESSAGES.DASHBOARD_FETCHED, await this._dashboard.overview());
  });
}
