import { Body, Controller, Get, HttpStatus, Param, Post, Res, UseGuards } from "@nestjs/common";
import { ApiAcceptedResponse, ApiCookieAuth, ApiTags } from "@nestjs/swagger";
import type { Response } from "express";
import { AuthGuard } from "../auth/auth.guard";
import { CurrentUser } from "../auth/current-user.decorator";
import type { JwtPayload } from "../auth/types/jwt-payload.type";
import { TOP_UP_REPORTS, TOP_UPS } from "../constants/limits";
import { TOP_UP_MESSAGES as M } from "../constants/messages";
import { RateLimit } from "../rate-limit/rate-limit.guard";
import { success } from "../utils/api-response";
import { ApiResult } from "../utils/api-result.decorator";
import { ConfirmTopUpDto } from "./dto/confirm-top-up.dto";
import { StartTopUpDto } from "./dto/start-top-up.dto";
import { TopUpParamDto } from "./dto/top-up-param.dto";
import { TopUpOptionsDto, TopUpOrderDto, TopUpResultDto } from "./dto/top-up.dto";
import { TopUpsService } from "./top-ups.service";

/** Adding money to a wallet through Razorpay. */
@ApiCookieAuth()
@ApiTags("Top-ups")
@UseGuards(AuthGuard)
@Controller("payments/topups")
export class TopUpsController {
  constructor(private readonly topUpsService: TopUpsService) {}

  /** Whether money can be added through Razorpay, and whether that is its test mode. */
  @ApiResult(HttpStatus.OK, TopUpOptionsDto)
  @Get()
  options() {
    return success(M.OPTIONS_FETCHED, this.topUpsService.options());
  }

  /** Opens a Razorpay order for the signed-in driver's or owner's wallet. */
  @ApiResult(HttpStatus.CREATED, TopUpOrderDto)
  @RateLimit(TOP_UPS)
  @Post()
  async start(@CurrentUser() user: JwtPayload, @Body() { amountRupees }: StartTopUpDto) {
    return success(M.STARTED, await this.topUpsService.start(user, amountRupees));
  }

  /** The browser's report of a payment. The wallet is credited only when Razorpay itself says that it took the money. */
  @ApiResult(HttpStatus.OK, TopUpResultDto)
  @ApiAcceptedResponse({ description: "The payment is real, and the money is on its way" })
  @RateLimit(TOP_UP_REPORTS)
  @Post(":id/confirm")
  async confirm(@CurrentUser() user: JwtPayload, @Param() { id }: TopUpParamDto, @Body() { paymentId, signature }: ConfirmTopUpDto, @Res({ passthrough: true }) response: Response) {
    const credited = await this.topUpsService.confirm(user, id, paymentId, signature);
    if (!credited) response.status(HttpStatus.ACCEPTED);
    return success(credited ? M.CREDITED : M.ON_ITS_WAY, { credited });
  }
}
