import { Controller, Get, HttpStatus, Param, UseGuards } from "@nestjs/common";
import { ApiCookieAuth, ApiQuery, ApiTags } from "@nestjs/swagger";
import { AuthGuard } from "../auth/auth.guard";
import { CurrentUser } from "../auth/current-user.decorator";
import type { JwtPayload } from "../auth/types/jwt-payload.type";
import { NEARBY_SEARCHES } from "../constants/limits";
import { NEARBY_MESSAGES } from "../constants/messages";
import { RateLimit } from "../rate-limit/rate-limit.guard";
import { Roles } from "../roles/roles.decorator";
import { RolesGuard } from "../roles/roles.guard";
import { toPublicStationDto } from "../stations/station.mapper";
import { success } from "../utils/api-response";
import { ApiResult } from "../utils/api-result.decorator";
import { QueryFields } from "../utils/query-fields.decorator";
import { NearbyQueryDto } from "./dto/queries.dto";
import { NearbyStationsDto } from "./dto/responses.dto";
import { NearbyStationsService } from "./nearby-stations.service";

/** The rest of /cars is the user service's. */
@ApiCookieAuth()
@ApiTags("Map")
@Roles("user")
@UseGuards(AuthGuard, RolesGuard)
@Controller("cars")
export class NearbyStationsController {
  constructor(private readonly nearbyStationsService: NearbyStationsService) {}

  /** The nearest stations with this car's connector. */
  @ApiQuery({ type: NearbyQueryDto })
  @ApiResult(HttpStatus.OK, NearbyStationsDto)
  @RateLimit(NEARBY_SEARCHES)
  @Get(":id/nearby-stations")
  async nearby(@CurrentUser() me: JwtPayload, @Param("id") carId: string, @QueryFields() { lat, lng }: NearbyQueryDto) {
    const { stations, limit, truncated } = await this.nearbyStationsService.forCar(me.userId, carId, lat, lng);
    return success<NearbyStationsDto>(NEARBY_MESSAGES.FETCHED, {
      limit,
      truncated,
      stations: stations.map((f) => ({
        station: toPublicStationDto(f.station),
        distanceKm: Math.round(f.distanceKm * 10) / 10,
        ...(f.connectorPowerKw !== undefined ? { connectorPowerKw: f.connectorPowerKw } : {}),
      })),
    });
  }
}
