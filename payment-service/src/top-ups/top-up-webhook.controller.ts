import { Controller, Headers, HttpCode, HttpStatus, Post, type RawBodyRequest, Req } from "@nestjs/common";
import { ApiBody, ApiHeader, ApiOkResponse, ApiTags } from "@nestjs/swagger";
import type { Request } from "express";
import { TOP_UP_WEBHOOKS } from "../constants/limits";
import { RateLimit } from "../rate-limit/rate-limit.guard";
import { success } from "../utils/api-response";
import { TopUpsService } from "./top-ups.service";

/** No session: Razorpay calls this, and signs the raw body. It refuses addresses with its own name in them, hence this one. */
@ApiTags("Webhooks")
@Controller("webhooks")
export class TopUpWebhookController {
  constructor(private readonly topUpsService: TopUpsService) {}

  /** An error answer makes the sender report again. */
  @ApiHeader({ name: "x-razorpay-signature", description: "HMAC-SHA256 of the raw body" })
  @ApiBody({ schema: { type: "object" } })
  @ApiOkResponse({ description: "Dealt with, or kept for a person to look at" })
  @HttpCode(HttpStatus.OK)
  @RateLimit(TOP_UP_WEBHOOKS)
  @Post("topups")
  async topups(@Req() request: RawBodyRequest<Request>, @Headers("x-razorpay-signature") signature: string | undefined) {
    await this.topUpsService.handleWebhook(request.rawBody ?? Buffer.alloc(0), signature, request.body as unknown);
    return success("ok");
  }
}
