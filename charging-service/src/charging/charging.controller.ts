import { Controller, Get, HttpStatus, Param, UseGuards } from "@nestjs/common";
import { ApiCookieAuth, ApiTags } from "@nestjs/swagger";
import { AuthGuard } from "../auth/auth.guard";
import { CurrentUser } from "../auth/current-user.decorator";
import type { JwtPayload } from "../auth/types/jwt-payload.type";
import { PROGRESS_READS } from "../constants/limits";
import { CHARGING_MESSAGES } from "../constants/messages";
import { RateLimit } from "../rate-limit/rate-limit.guard";
import { success } from "../utils/api-response";
import { ApiResult } from "../utils/api-result.decorator";
import { toChargingRecordDto } from "./charging.mapper";
import { ChargingService } from "./charging.service";
import { SessionRecordDto } from "./dto/charging-record.dto";
import { SessionParamDto } from "./dto/session-param.dto";

/** What a driver and a station's owner follow while a session runs. */
@ApiCookieAuth()
@ApiTags("Charging")
@UseGuards(AuthGuard)
@Controller("charging")
export class ChargingController {
  constructor(private readonly chargingService: ChargingService) {}

  /** Live progress of one booking or walk-in, for its driver and the station's owner. */
  @ApiResult(HttpStatus.OK, SessionRecordDto)
  @RateLimit(PROGRESS_READS)
  @Get("sessions/:kind/:id")
  async session(@CurrentUser() user: JwtPayload, @Param() { kind, id }: SessionParamDto) {
    const record = await this.chargingService.forSession(user.userId, kind, id);
    return success<SessionRecordDto>(CHARGING_MESSAGES.FETCHED, { record: record ? toChargingRecordDto(record) : null });
  }
}
