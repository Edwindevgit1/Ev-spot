import { Body, Controller, Get, HttpStatus, Param, Patch, UseGuards } from "@nestjs/common";
import { ApiCookieAuth, ApiQuery, ApiTags } from "@nestjs/swagger";
import { AuthGuard } from "../auth/auth.guard";
import { CurrentUser } from "../auth/current-user.decorator";
import type { JwtPayload } from "../auth/types/jwt-payload.type";
import { OWNER_WALK_IN_WRITES } from "../constants/limits";
import { STUCK_PAYMENT_MESSAGES, WALKIN_MESSAGES } from "../constants/messages";
import { CorrectEnergyDto, CorrectionPreviewQueryDto } from "../energy-payments/dto/correct-energy.dto";
import { CorrectionPreviewWrapperDto } from "../energy-payments/dto/energy-correction.dto";
import { StuckPaymentService } from "../energy-payments/stuck-payment.service";
import { RateLimit } from "../rate-limit/rate-limit.guard";
import { Roles } from "../roles/roles.decorator";
import { RolesGuard } from "../roles/roles.guard";
import { type ApiResponseBody, success } from "../utils/api-response";
import { ApiResult } from "../utils/api-result.decorator";
import { QueryFields } from "../utils/query-fields.decorator";
import { AcceptWalkInDto, DeclineWalkInDto, FinishWalkInDto, StartWalkInDto } from "./dto/owner-walk-in-action.dto";
import { OwnerWalkInDetailWrapperDto, OwnerWalkInListDto } from "./dto/owner-walk-in.dto";
import { toOwnerWalkInDetail, toOwnerWalkInRow } from "./mappers/owner-walk-in.mapper";
import { OwnerWalkInsService } from "./owner-walk-ins.service";

/** The walk-ins at an owner's own stations. The service checks that each one is at a station of theirs. */
@ApiCookieAuth()
@ApiTags("Owner: walk-ins")
@Roles("owner")
@UseGuards(AuthGuard, RolesGuard)
@Controller("owner/walk-ins")
export class OwnerWalkInsController {
  constructor(
    private readonly ownerWalkInsService: OwnerWalkInsService,
    private readonly stuckPaymentService: StuckPaymentService,
  ) {}

  /** Newest first. */
  @ApiResult(HttpStatus.OK, OwnerWalkInListDto)
  @Get()
  async list(@CurrentUser() owner: JwtPayload) {
    const { walkIns } = await this.ownerWalkInsService.list(owner.userId);
    return success<OwnerWalkInListDto>(WALKIN_MESSAGES.FETCHED, { walkIns: walkIns.map(toOwnerWalkInRow) });
  }

  @ApiResult(HttpStatus.OK, OwnerWalkInDetailWrapperDto)
  @Get(":id")
  async get(@CurrentUser() owner: JwtPayload, @Param("id") id: string) {
    return await this.answer(WALKIN_MESSAGES.FETCHED, owner, id);
  }

  /** Reserves a charger for the driver. */
  @ApiResult(HttpStatus.OK, OwnerWalkInDetailWrapperDto)
  @RateLimit(OWNER_WALK_IN_WRITES)
  @Patch(":id/accept")
  async accept(@CurrentUser() owner: JwtPayload, @Param("id") id: string, @Body() { chargerIndex }: AcceptWalkInDto) {
    await this.ownerWalkInsService.accept(owner.userId, id, chargerIndex);
    return await this.answer(WALKIN_MESSAGES.ACCEPTED, owner, id);
  }

  /** The station has no charger for this driver. */
  @ApiResult(HttpStatus.OK, OwnerWalkInDetailWrapperDto)
  @RateLimit(OWNER_WALK_IN_WRITES)
  @Patch(":id/reject")
  async reject(@CurrentUser() owner: JwtPayload, @Param("id") id: string, @Body() { reason }: DeclineWalkInDto) {
    await this.ownerWalkInsService.reject(owner.userId, id, reason);
    return await this.answer(WALKIN_MESSAGES.REJECTED, owner, id);
  }

  /** Withdraws a reserved charger before charging starts. */
  @ApiResult(HttpStatus.OK, OwnerWalkInDetailWrapperDto)
  @RateLimit(OWNER_WALK_IN_WRITES)
  @Patch(":id/cancel")
  async cancel(@CurrentUser() owner: JwtPayload, @Param("id") id: string, @Body() { reason }: DeclineWalkInDto) {
    await this.ownerWalkInsService.cancelReservation(owner.userId, id, reason);
    return await this.answer(WALKIN_MESSAGES.OWNER_CANCELLED, owner, id);
  }

  @ApiResult(HttpStatus.OK, OwnerWalkInDetailWrapperDto)
  @RateLimit(OWNER_WALK_IN_WRITES)
  @Patch(":id/start")
  async start(@CurrentUser() owner: JwtPayload, @Param("id") id: string, @Body() { socCurrent, socTarget }: StartWalkInDto) {
    await this.ownerWalkInsService.start(owner.userId, id, { current: socCurrent, target: socTarget });
    return await this.answer(WALKIN_MESSAGES.STARTED, owner, id);
  }

  /** Charging is done: the energy delivered sets the price, which the driver then pays. */
  @ApiResult(HttpStatus.OK, OwnerWalkInDetailWrapperDto)
  @RateLimit(OWNER_WALK_IN_WRITES)
  @Patch(":id/finish")
  async finish(@CurrentUser() owner: JwtPayload, @Param("id") id: string, @Body() { consumedKwh }: FinishWalkInDto) {
    await this.ownerWalkInsService.finish(owner.userId, id, consumedKwh);
    return await this.answer(WALKIN_MESSAGES.FINISHED, owner, id);
  }

  /** Corrects the energy delivered, while the driver has not paid. The amount due follows. */
  @ApiResult(HttpStatus.OK, OwnerWalkInDetailWrapperDto)
  @RateLimit(OWNER_WALK_IN_WRITES)
  @Patch(":id/energy-correction")
  async correctEnergy(@CurrentUser() owner: JwtPayload, @Param("id") id: string, @Body() { consumedKwh, reason }: CorrectEnergyDto) {
    await this.stuckPaymentService.correctEnergy("walk_in", owner.userId, id, consumedKwh, reason);
    return await this.answer(STUCK_PAYMENT_MESSAGES.CORRECTED, owner, id);
  }

  /** What such a correction would make the driver owe. Nothing is written. */
  @ApiResult(HttpStatus.OK, CorrectionPreviewWrapperDto)
  @ApiQuery({ type: CorrectionPreviewQueryDto })
  @Get(":id/energy-correction/preview")
  async previewCorrection(@CurrentUser() owner: JwtPayload, @Param("id") id: string, @QueryFields() { consumedKwh }: CorrectionPreviewQueryDto) {
    return success<CorrectionPreviewWrapperDto>(STUCK_PAYMENT_MESSAGES.PREVIEWED, { preview: await this.stuckPaymentService.previewCorrection("walk_in", owner.userId, id, consumedKwh) });
  }

  /** After an action the walk-in is read again, so every answer has the same full shape. */
  private async answer(message: string, owner: JwtPayload, id: string): Promise<ApiResponseBody<OwnerWalkInDetailWrapperDto>> {
    const { walkIn, station } = await this.ownerWalkInsService.get(owner.userId, id);
    return success(message, { walkIn: toOwnerWalkInDetail(walkIn, station) });
  }
}
