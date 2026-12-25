import { Body, Controller, Get, HttpStatus, Param, Patch, Put, UseGuards } from "@nestjs/common";
import { ApiCookieAuth, ApiParam, ApiQuery, ApiTags } from "@nestjs/swagger";
import { AuthGuard } from "../auth/auth.guard";
import { CurrentUser } from "../auth/current-user.decorator";
import type { JwtPayload } from "../auth/types/jwt-payload.type";
import { PLAN_PRICE_LIMIT, PLAN_SWITCH_LIMIT } from "../constants/limits";
import { SUBSCRIPTION_MESSAGES as M } from "../constants/messages";
import { ImportGateGuard } from "../legacy-import/import-gate.guard";
import { ImportGateService } from "../legacy-import/import-gate.service";
import { RateLimit } from "../rate-limit/rate-limit.guard";
import { Roles } from "../roles/roles.decorator";
import { RolesGuard } from "../roles/roles.guard";
import { success } from "../utils/api-response";
import { ApiResult } from "../utils/api-result.decorator";
import { QueryFields } from "../utils/query-fields.decorator";
import { AdminOwnersQueryDto } from "./dto/admin-owners-query.dto";
import { PlanModelParamDto } from "./dto/plan-model-param.dto";
import { AdminOwnersDto, ChangedPlanDto, OwnerStandingDto, PlansDto, SubscriptionSummaryDto } from "./dto/subscription.dto";
import { SetEnabledDto, UpdatePlanDto } from "./dto/update-plan.dto";
import { toPlanChanges } from "./subscription.mapper";
import { SubscriptionService } from "./subscription.service";

/** The two plans, their prices, and which owner is on which. */
@ApiCookieAuth()
@ApiTags("Admin")
@Roles("admin")
@UseGuards(AuthGuard, RolesGuard)
@Controller("admin")
export class AdminSubscriptionController {
  constructor(
    private readonly subscriptionService: SubscriptionService,
    private readonly importGateService: ImportGateService,
  ) {}

  /** Both plans, also one that is off. */
  @ApiResult(HttpStatus.OK, PlansDto)
  @UseGuards(ImportGateGuard)
  @Get("subscriptions/plans")
  async plans() {
    return success<PlansDto>(M.PLANS_FETCHED, { plans: await this.subscriptionService.adminPlans() });
  }

  /** Sets a plan's price, and optionally switches it on or off. */
  @ApiResult(HttpStatus.OK, ChangedPlanDto)
  @RateLimit(PLAN_PRICE_LIMIT)
  @Put("subscriptions/plans/:model")
  async updatePlan(@CurrentUser() user: JwtPayload, @Param() { model }: PlanModelParamDto, @Body() body: UpdatePlanDto) {
    const changes = toPlanChanges(body);
    await this.importGateService.assertReady();
    return success<ChangedPlanDto>(M.PLAN_UPDATED, { plan: await this.subscriptionService.updatePlan(user.userId, model, changes) });
  }

  /** Switches a plan on or off. */
  @ApiResult(HttpStatus.OK, ChangedPlanDto)
  @RateLimit(PLAN_SWITCH_LIMIT)
  @Patch("subscriptions/plans/:model/enabled")
  async setEnabled(@CurrentUser() user: JwtPayload, @Param() { model }: PlanModelParamDto, @Body() { enabled }: SetEnabledDto) {
    await this.importGateService.assertReady();
    return success<ChangedPlanDto>(enabled ? M.PLAN_ENABLED : M.PLAN_DISABLED, { plan: await this.subscriptionService.updatePlan(user.userId, model, { enabled }) });
  }

  /** Every owner with their current or latest plan. */
  @ApiQuery({ type: AdminOwnersQueryDto })
  @ApiResult(HttpStatus.OK, AdminOwnersDto)
  @Get("subscriptions/owners")
  async owners(@QueryFields() { status }: AdminOwnersQueryDto) {
    await this.importGateService.assertReady();
    return success<AdminOwnersDto>(M.OWNERS_FETCHED, { owners: await this.subscriptionService.owners(status) });
  }

  /** How many owners are on which plan, and what the plans earned. */
  @ApiResult(HttpStatus.OK, SubscriptionSummaryDto)
  @UseGuards(ImportGateGuard)
  @Get("subscriptions/summary")
  async summary() {
    return success(M.SUMMARY_FETCHED, await this.subscriptionService.summary());
  }

  /** One owner's standing, for the review of their station. */
  @ApiParam({ name: "id", type: String })
  @ApiResult(HttpStatus.OK, OwnerStandingDto)
  @UseGuards(ImportGateGuard)
  @Get("owners/:id/subscription")
  async ownerStanding(@Param("id") id: string) {
    return success<OwnerStandingDto>(M.OWNERS_FETCHED, { standing: await this.subscriptionService.ownerStanding(id) });
  }
}
