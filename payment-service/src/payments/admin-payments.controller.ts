import { Controller, Get, HttpStatus, UseGuards } from "@nestjs/common";
import { ApiCookieAuth, ApiTags } from "@nestjs/swagger";
import { AuthGuard } from "../auth/auth.guard";
import { SUBSCRIPTION_MESSAGES as M } from "../constants/messages";
import { ImportGateGuard } from "../legacy-import/import-gate.guard";
import { Roles } from "../roles/roles.decorator";
import { RolesGuard } from "../roles/roles.guard";
import { success } from "../utils/api-response";
import { ApiResult } from "../utils/api-result.decorator";
import { CommissionsDto } from "./dto/commission.dto";
import { PaymentsDto } from "./dto/payment.dto";
import { RevenueDto } from "./dto/revenue.dto";
import { PlanPaymentsService } from "./plan-payments.service";

/** What plans bring in. */
@ApiCookieAuth()
@ApiTags("Admin")
@Roles("admin")
@UseGuards(AuthGuard, RolesGuard, ImportGateGuard)
@Controller("admin/subscriptions")
export class AdminPaymentsController {
  constructor(private readonly planPaymentsService: PlanPaymentsService) {}

  /** Real money collected, with simulated and unclassified money kept apart from it. */
  @ApiResult(HttpStatus.OK, RevenueDto)
  @Get("revenue")
  async revenue() {
    return success(M.REVENUE_FETCHED, await this.planPaymentsService.revenue());
  }

  /** The latest plan payments of every owner. */
  @ApiResult(HttpStatus.OK, PaymentsDto)
  @Get("payments")
  async payments() {
    return success(M.PAYMENTS_FETCHED, { payments: await this.planPaymentsService.adminPayments() });
  }

  /** The latest commissions of every owner. */
  @ApiResult(HttpStatus.OK, CommissionsDto)
  @Get("commissions")
  async commissions() {
    return success(M.COMMISSIONS_FETCHED, { commissions: await this.planPaymentsService.adminCommissions() });
  }
}
