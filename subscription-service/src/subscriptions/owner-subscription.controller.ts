import { Body, Controller, Get, HttpStatus, Post, UseGuards } from "@nestjs/common";
import { ApiCookieAuth, ApiTags } from "@nestjs/swagger";
import { AuthGuard } from "../auth/auth.guard";
import { CurrentUser } from "../auth/current-user.decorator";
import type { JwtPayload } from "../auth/types/jwt-payload.type";
import { OWNER_WRITES } from "../constants/limits";
import { SUBSCRIPTION_MESSAGES as M } from "../constants/messages";
import { ImportGateGuard } from "../legacy-import/import-gate.guard";
import { ImportGateService } from "../legacy-import/import-gate.service";
import { RateLimit } from "../rate-limit/rate-limit.guard";
import { Roles } from "../roles/roles.decorator";
import { RolesGuard } from "../roles/roles.guard";
import { success } from "../utils/api-response";
import { ApiResult } from "../utils/api-result.decorator";
import { AcceptCommissionDto } from "./dto/accept-commission.dto";
import { SelectPlanDto } from "./dto/select-plan.dto";
import { ChangedSubscriptionDto, CurrentSubscriptionDto, HistoryDto, OwnerPlansDto } from "./dto/subscription.dto";
import { SubscriptionService } from "./subscription.service";

/** A station owner's own plan. */
@ApiCookieAuth()
@ApiTags("Owner")
@Roles("owner")
@UseGuards(AuthGuard, RolesGuard)
@Controller("owner/subscription")
export class OwnerSubscriptionController {
  constructor(
    private readonly subscriptionService: SubscriptionService,
    private readonly importGateService: ImportGateService,
  ) {}

  /** The plans that can be chosen now, and where the owner stands. */
  @ApiResult(HttpStatus.OK, OwnerPlansDto)
  @UseGuards(ImportGateGuard)
  @Get("plans")
  async plans(@CurrentUser() user: JwtPayload) {
    return success(M.PLANS_FETCHED, await this.subscriptionService.plans(user.userId));
  }

  /** The owner's plan, what they chose and have not paid for, and what they may do with it. */
  @ApiResult(HttpStatus.OK, CurrentSubscriptionDto)
  @UseGuards(ImportGateGuard)
  @Get("current")
  async current(@CurrentUser() user: JwtPayload) {
    return success(M.CURRENT_FETCHED, await this.subscriptionService.current(user.userId));
  }

  /** Every plan the owner had, and every payment for one. */
  @ApiResult(HttpStatus.OK, HistoryDto)
  @UseGuards(ImportGateGuard)
  @Get("history")
  async history(@CurrentUser() user: JwtPayload) {
    return success(M.HISTORY_FETCHED, await this.subscriptionService.history(user.userId));
  }

  /** Chooses a plan. It starts once it is paid for, or its terms are accepted. */
  @ApiResult(HttpStatus.CREATED, ChangedSubscriptionDto)
  @RateLimit(OWNER_WRITES)
  @Post("select")
  async select(@CurrentUser() user: JwtPayload, @Body() { model }: SelectPlanDto) {
    await this.importGateService.assertReady();
    return success<ChangedSubscriptionDto>(M.SELECTED, { subscription: await this.subscriptionService.select(user.userId, model) });
  }

  /** Accepting the terms is what activates a commission plan. */
  @ApiResult(HttpStatus.OK, ChangedSubscriptionDto)
  @RateLimit(OWNER_WRITES)
  @Post("commission/accept")
  async acceptCommission(@CurrentUser() user: JwtPayload, @Body() { subscriptionId, accept }: AcceptCommissionDto) {
    await this.importGateService.assertReady();
    return success<ChangedSubscriptionDto>(M.COMMISSION_ACTIVATED, { subscription: await this.subscriptionService.acceptCommission(user.userId, subscriptionId, accept) });
  }

  /** Ends the plan at once. */
  @ApiResult(HttpStatus.OK, CurrentSubscriptionDto)
  @UseGuards(ImportGateGuard)
  @RateLimit(OWNER_WRITES)
  @Post("cancel")
  async cancel(@CurrentUser() user: JwtPayload) {
    return success(M.CANCELLED, await this.subscriptionService.cancel(user.userId));
  }
}
