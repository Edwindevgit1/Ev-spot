import { Body, Controller, Get, HttpStatus, Param, Post, Res, UseGuards } from "@nestjs/common";
import { ApiAcceptedResponse, ApiCookieAuth, ApiTags } from "@nestjs/swagger";
import type { Response } from "express";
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
import { OwnerCommissionsDto } from "./dto/commission.dto";
import { PayPlanDto } from "./dto/pay-plan.dto";
import { PaymentParamDto } from "./dto/payment-param.dto";
import { PaidPlanDto, PaymentOrderDto, SettledPaymentDto } from "./dto/payment.dto";
import { TestPaymentDto } from "./dto/test-payment.dto";
import { VerifyPaymentDto } from "./dto/verify-payment.dto";
import { PlanPaymentsService } from "./plan-payments.service";

/** Paying for a station owner's own plan. */
@ApiCookieAuth()
@ApiTags("Owner")
@Roles("owner")
@UseGuards(AuthGuard, RolesGuard)
@Controller("owner/subscription")
export class OwnerPaymentsController {
  constructor(
    private readonly planPaymentsService: PlanPaymentsService,
    private readonly importGateService: ImportGateService,
  ) {}

  /** What the platform took of each paid charging session. */
  @ApiResult(HttpStatus.OK, OwnerCommissionsDto)
  @UseGuards(ImportGateGuard)
  @Get("commissions")
  async commissions(@CurrentUser() user: JwtPayload) {
    return success(M.COMMISSIONS_FETCHED, await this.planPaymentsService.commissions(user.userId));
  }

  /** Opens a gateway order for the pending fixed selection. */
  @ApiResult(HttpStatus.CREATED, PaymentOrderDto)
  @RateLimit(OWNER_WRITES)
  @Post("fixed/pay")
  async pay(@CurrentUser() user: JwtPayload, @Body() { subscriptionId }: PayPlanDto) {
    await this.importGateService.assertReady();
    return success(M.PAYMENT_ORDER_CREATED, { payment: await this.planPaymentsService.startPayment(user.userId, subscriptionId) });
  }

  /** Pays the pending fixed selection from the wallet. The plan starts at once. */
  @ApiResult(HttpStatus.CREATED, PaidPlanDto)
  @RateLimit(OWNER_WRITES)
  @Post("fixed/pay/wallet")
  async payFromWallet(@CurrentUser() user: JwtPayload, @Body() { subscriptionId }: PayPlanDto) {
    await this.importGateService.assertReady();
    return success(M.PAID_FROM_WALLET, await this.planPaymentsService.payFromWallet(user.userId, subscriptionId));
  }

  /** Opens a gateway order for the next month of the active fixed plan. */
  @ApiResult(HttpStatus.CREATED, PaymentOrderDto)
  @UseGuards(ImportGateGuard)
  @RateLimit(OWNER_WRITES)
  @Post("fixed/renew")
  async renew(@CurrentUser() user: JwtPayload) {
    return success(M.PAYMENT_ORDER_CREATED, { payment: await this.planPaymentsService.renew(user.userId) });
  }

  /** Pays the next month from the wallet, at the price the owner agreed to. */
  @ApiResult(HttpStatus.CREATED, PaidPlanDto)
  @UseGuards(ImportGateGuard)
  @RateLimit(OWNER_WRITES)
  @Post("fixed/renew/wallet")
  async renewFromWallet(@CurrentUser() user: JwtPayload) {
    return success(M.PAID_FROM_WALLET, await this.planPaymentsService.renewFromWallet(user.userId));
  }

  /** The checkout result, with its signature. Nothing is applied from it: the gateway's own report carries the amount. */
  @ApiResult(HttpStatus.OK, SettledPaymentDto)
  @ApiAcceptedResponse({ description: "Received. It takes effect when the gateway confirms the amount" })
  @RateLimit(OWNER_WRITES)
  @Post("payments/:id/verify")
  async verify(@CurrentUser() user: JwtPayload, @Param() { id }: PaymentParamDto, @Body() { providerPaymentId, signature }: VerifyPaymentDto, @Res({ passthrough: true }) response: Response) {
    await this.importGateService.assertReady();
    const result = await this.planPaymentsService.verifyPayment(user.userId, id, providerPaymentId, signature);
    if (!result.awaitingConfirmation) return success(M.PAYMENT_VERIFIED, result);
    response.status(HttpStatus.ACCEPTED);
    return success(M.PAYMENT_AWAITING_CONFIRMATION, result);
  }

  /** While payments are simulated: completes or fails a payment as a gateway would. */
  @ApiResult(HttpStatus.OK, SettledPaymentDto)
  @RateLimit(OWNER_WRITES)
  @Post("payments/:id/test")
  async test(@CurrentUser() user: JwtPayload, @Param() { id }: PaymentParamDto, @Body() { outcome }: TestPaymentDto) {
    await this.importGateService.assertReady();
    const result = await this.planPaymentsService.testPayment(user.userId, id, outcome);
    return success(outcome === "success" ? M.PAYMENT_VERIFIED : M.PAYMENT_FAILED, result);
  }
}
