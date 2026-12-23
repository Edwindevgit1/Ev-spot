import type { NextResponse } from "next/server";
import { ADMIN_MESSAGES } from "../constants/messages";
import { StatusCode } from "../constants/statusCode";
import type { IAdminDashboardDTO } from "../dtos/adminDashboard.dto";
import type { IHttpRequest } from "../interfaces/common/IHttpRequest";
import type { AdminDashboardService } from "../services/dashboard/adminDashboard.service";
import { ResponseHelper } from "../utils/ResponseHelper";

export class AdminDashboardController {
  constructor(private _dashboard: AdminDashboardService) {}

  overview = async (_req: IHttpRequest): Promise<NextResponse> => ResponseHelper.success<IAdminDashboardDTO>(StatusCode.OK, ADMIN_MESSAGES.DASHBOARD_FETCHED, await this._dashboard.overview());
}
