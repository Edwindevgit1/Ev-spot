import { Controller, Headers, HttpCode, HttpStatus, Post, type RawBodyRequest, Req, UseGuards } from "@nestjs/common";
import { ApiBody, ApiHeader, ApiOkResponse, ApiTags } from "@nestjs/swagger";
import type { Request } from "express";
import { PAYMENT_REPORTS } from "../constants/limits";
import { ImportGateGuard } from "../legacy-import/import-gate.guard";
import { RateLimit } from "../rate-limit/rate-limit.guard";
import { success } from "../utils/api-response";
import { type GatewayEvent, PlanPaymentsService } from "./plan-payments.service";

/** No session: the gateway calls this. The signature over the raw body is the only credential. */
@ApiTags("Webhooks")
@Controller("webhooks")
export class PaymentWebhookController {
  constructor(private readonly planPaymentsService: PlanPaymentsService) {}

  /** An error answer makes the sender report again. */
  @ApiHeader({ name: "x-signature", description: "HMAC-SHA256 of the raw body" })
  @ApiBody({ schema: { type: "object" } })
  @ApiOkResponse({ description: "Dealt with, or kept for a person to look at" })
  @HttpCode(HttpStatus.OK)
  @UseGuards(ImportGateGuard)
  @RateLimit(PAYMENT_REPORTS)
  @Post("payments")
  async payments(@Req() request: RawBodyRequest<Request>, @Headers("x-signature") signature: string | undefined) {
    await this.planPaymentsService.handleWebhook(request.rawBody ?? "", signature, (request.body ?? {}) as GatewayEvent);
    return success("ok");
  }
}
