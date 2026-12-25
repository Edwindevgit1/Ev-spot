import { Body, Controller, Get, HttpStatus, Param, Post, Res, UseGuards } from "@nestjs/common";
import { ApiBody, ApiCookieAuth, ApiTags } from "@nestjs/swagger";
import type { Response } from "express";
import { AuthGuard } from "../auth/auth.guard";
import { CurrentUser } from "../auth/current-user.decorator";
import type { JwtPayload } from "../auth/types/jwt-payload.type";
import { WALK_IN_WRITES } from "../constants/limits";
import { WALKIN_MESSAGES } from "../constants/messages";
import { PayEnergyDto } from "../energy-payments/dto/pay-energy.dto";
import { RateLimit } from "../rate-limit/rate-limit.guard";
import { Roles } from "../roles/roles.decorator";
import { RolesGuard } from "../roles/roles.guard";
import { success } from "../utils/api-response";
import { ApiResult } from "../utils/api-result.decorator";
import { OptionalBody } from "../utils/optional-body.decorator";
import { CreateWalkInDto } from "./dto/create-walk-in.dto";
import { WalkInListDto, WalkInWrapperDto } from "./dto/walk-in.dto";
import { toWalkInDto } from "./mappers/walk-in.mapper";
import { WalkInsService } from "./walk-ins.service";

/** A driver who is at a station without a booking. */
@ApiCookieAuth()
@ApiTags("Walk-ins")
@Roles("user")
@UseGuards(AuthGuard, RolesGuard)
@Controller("walk-ins")
export class WalkInsController {
  constructor(private readonly walkInsService: WalkInsService) {}

  /** The driver's most recent walk-ins, newest first. */
  @ApiResult(HttpStatus.OK, WalkInListDto)
  @Get()
  async list(@CurrentUser() user: JwtPayload) {
    const walkIns = await this.walkInsService.list(user.userId);
    return success<WalkInListDto>(WALKIN_MESSAGES.FETCHED, { walkIns: walkIns.map(toWalkInDto) });
  }

  /** Asks the station for a charger now. 201 for a new walk-in; 200 for a repeat of one made earlier with the same key. */
  @ApiResult(HttpStatus.CREATED, WalkInWrapperDto)
  @RateLimit(WALK_IN_WRITES)
  @Post()
  async create(@CurrentUser() user: JwtPayload, @Body() { stationId, carId, clientRequestId }: CreateWalkInDto, @Res({ passthrough: true }) response: Response) {
    const { walkIn, replayed } = await this.walkInsService.request(user.userId, stationId, carId, clientRequestId);
    if (replayed) response.status(HttpStatus.OK);
    // `replayed` is only reported to callers that sent a key.
    return success<WalkInWrapperDto>(WALKIN_MESSAGES.REQUESTED, { walkIn: toWalkInDto(walkIn), ...(clientRequestId ? { replayed } : {}) });
  }

  /** Only before charging has started. Nothing was charged. */
  @ApiResult(HttpStatus.OK, WalkInWrapperDto)
  @RateLimit(WALK_IN_WRITES)
  @Post(":id/cancel")
  async cancel(@CurrentUser() user: JwtPayload, @Param("id") id: string) {
    return success<WalkInWrapperDto>(WALKIN_MESSAGES.CANCELLED, { walkIn: toWalkInDto(await this.walkInsService.cancel(user.userId, id)) });
  }

  /** Pays the exact cost of the finished session from the driver's wallet, and completes it. */
  @ApiResult(HttpStatus.OK, WalkInWrapperDto)
  @ApiBody({ type: PayEnergyDto, required: false })
  @RateLimit(WALK_IN_WRITES)
  @Post(":id/pay")
  async pay(@CurrentUser() user: JwtPayload, @Param("id") id: string, @OptionalBody() { expectedAmountPaise }: PayEnergyDto) {
    return success<WalkInWrapperDto>(WALKIN_MESSAGES.PAID, { walkIn: toWalkInDto(await this.walkInsService.pay(user.userId, id, expectedAmountPaise)) });
  }
}
