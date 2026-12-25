import { Controller, Get, HttpStatus, UseGuards } from "@nestjs/common";
import { ApiCookieAuth, ApiTags } from "@nestjs/swagger";
import { AuthGuard } from "../auth/auth.guard";
import { CurrentUser } from "../auth/current-user.decorator";
import type { JwtPayload } from "../auth/types/jwt-payload.type";
import { CHARGING_MESSAGES } from "../constants/messages";
import { Roles } from "../roles/roles.decorator";
import { RolesGuard } from "../roles/roles.guard";
import { success } from "../utils/api-response";
import { ApiResult } from "../utils/api-result.decorator";
import { toChargingRecordDto } from "./charging.mapper";
import { ChargingService } from "./charging.service";
import { OwnerRecordsDto } from "./dto/charging-record.dto";

@ApiCookieAuth()
@ApiTags("Owner")
@Roles("owner")
@UseGuards(AuthGuard, RolesGuard)
@Controller("owner/charging")
export class OwnerChargingController {
  constructor(private readonly chargingService: ChargingService) {}

  /** The energy records of the signed-in owner's chargers, newest first. */
  @ApiResult(HttpStatus.OK, OwnerRecordsDto)
  @Get("records")
  async records(@CurrentUser() user: JwtPayload) {
    return success<OwnerRecordsDto>(CHARGING_MESSAGES.FETCHED, { records: (await this.chargingService.listForOwner(user.userId)).map(toChargingRecordDto) });
  }
}
