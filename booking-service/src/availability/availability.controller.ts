import { Controller, Get, HttpStatus, UseGuards } from "@nestjs/common";
import { ApiCookieAuth, ApiQuery, ApiTags } from "@nestjs/swagger";
import { AuthGuard } from "../auth/auth.guard";
import { CurrentUser } from "../auth/current-user.decorator";
import type { JwtPayload } from "../auth/types/jwt-payload.type";
import { AVAILABILITY_LOOKUPS } from "../constants/limits";
import { AVAILABILITY_MESSAGES } from "../constants/messages";
import { RateLimit } from "../rate-limit/rate-limit.guard";
import { Roles } from "../roles/roles.decorator";
import { RolesGuard } from "../roles/roles.guard";
import { success } from "../utils/api-response";
import { ApiResult } from "../utils/api-result.decorator";
import { QueryFields } from "../utils/query-fields.decorator";
import { AvailabilityService } from "./availability.service";
import { AvailabilityDto } from "./dto/availability.dto";
import { AvailabilityQueryDto } from "./dto/query-availability.dto";

@ApiCookieAuth()
@ApiTags("Map")
@Roles("user")
@UseGuards(AuthGuard, RolesGuard)
@Controller("map/stations")
export class AvailabilityController {
  constructor(private readonly availabilityService: AvailabilityService) {}

  /** What EV Spot has recorded on each charger of these stations right now. Not a promise that a charger is free. */
  @ApiResult(HttpStatus.OK, AvailabilityDto)
  @ApiQuery({ type: AvailabilityQueryDto })
  @RateLimit(AVAILABILITY_LOOKUPS)
  @Get("availability")
  async get(@CurrentUser() user: JwtPayload, @QueryFields() { ids, carId }: AvailabilityQueryDto) {
    return success<AvailabilityDto>(AVAILABILITY_MESSAGES.FETCHED, await this.availabilityService.forStations(user.userId, ids, carId));
  }
}
