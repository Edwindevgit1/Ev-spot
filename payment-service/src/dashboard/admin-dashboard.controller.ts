import { Controller, Get, HttpStatus, UseGuards } from "@nestjs/common";
import { ApiCookieAuth, ApiTags } from "@nestjs/swagger";
import { AuthGuard } from "../auth/auth.guard";
import { ADMIN_MESSAGES } from "../constants/messages";
import { ImportGateGuard } from "../legacy-import/import-gate.guard";
import { Roles } from "../roles/roles.decorator";
import { RolesGuard } from "../roles/roles.guard";
import { success } from "../utils/api-response";
import { ApiResult } from "../utils/api-result.decorator";
import { AdminDashboardService } from "./admin-dashboard.service";
import { AdminDashboardDto } from "./dto/admin-dashboard.dto";

@ApiCookieAuth()
@ApiTags("Admin")
@Roles("admin")
@UseGuards(AuthGuard, RolesGuard, ImportGateGuard)
@Controller("admin/dashboard")
export class AdminDashboardController {
  constructor(private readonly adminDashboardService: AdminDashboardService) {}

  /** The platform's figures, in one read. */
  @ApiResult(HttpStatus.OK, AdminDashboardDto)
  @Get()
  async overview() {
    return success(ADMIN_MESSAGES.DASHBOARD_FETCHED, await this.adminDashboardService.overview());
  }
}
