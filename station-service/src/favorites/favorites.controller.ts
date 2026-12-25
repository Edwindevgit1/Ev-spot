import { Controller, Delete, Get, HttpStatus, Param, Put, UseGuards } from "@nestjs/common";
import { ApiCookieAuth, ApiTags } from "@nestjs/swagger";
import { AuthGuard } from "../auth/auth.guard";
import { CurrentUser } from "../auth/current-user.decorator";
import type { JwtPayload } from "../auth/types/jwt-payload.type";
import { FAVORITE_ADDS, FAVORITE_REMOVES } from "../constants/limits";
import { FAVORITE_MESSAGES } from "../constants/messages";
import { RateLimit } from "../rate-limit/rate-limit.guard";
import { Roles } from "../roles/roles.decorator";
import { RolesGuard } from "../roles/roles.guard";
import { toPublicStationDto } from "../stations/station.mapper";
import { success } from "../utils/api-response";
import { ApiResult } from "../utils/api-result.decorator";
import { FavoritesDto } from "./dto/favorites.dto";
import { FavoritesService } from "./favorites.service";

/** Each favorite is the signed-in driver's own. */
@ApiCookieAuth()
@ApiTags("Favorites")
@Roles("user")
@UseGuards(AuthGuard, RolesGuard)
@Controller("favorites")
export class FavoritesController {
  constructor(private readonly favoritesService: FavoritesService) {}

  @ApiResult(HttpStatus.OK, FavoritesDto)
  @Get()
  async list(@CurrentUser() me: JwtPayload) {
    const { stationIds, stations } = await this.favoritesService.list(me.userId);
    return success<FavoritesDto>(FAVORITE_MESSAGES.FETCHED, { stationIds, stations: stations.map(toPublicStationDto) });
  }

  @ApiResult(HttpStatus.OK)
  @RateLimit(FAVORITE_ADDS)
  @Put(":stationId")
  async add(@CurrentUser() me: JwtPayload, @Param("stationId") stationId: string) {
    await this.favoritesService.add(me.userId, stationId);
    return success(FAVORITE_MESSAGES.ADDED, null);
  }

  @ApiResult(HttpStatus.OK)
  @RateLimit(FAVORITE_REMOVES)
  @Delete(":stationId")
  async remove(@CurrentUser() me: JwtPayload, @Param("stationId") stationId: string) {
    await this.favoritesService.remove(me.userId, stationId);
    return success(FAVORITE_MESSAGES.REMOVED, null);
  }
}
