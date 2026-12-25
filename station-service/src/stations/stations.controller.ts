import { Body, Controller, Delete, Get, HttpCode, HttpStatus, Param, Patch, Post, UseGuards } from "@nestjs/common";
import { ApiCookieAuth, ApiTags } from "@nestjs/swagger";
import { AuthGuard } from "../auth/auth.guard";
import { CurrentUser } from "../auth/current-user.decorator";
import type { JwtPayload } from "../auth/types/jwt-payload.type";
import { STATION_CREATES, STATION_DELETES, STATION_RESUBMITS, STATION_UPDATES } from "../constants/limits";
import { STATION_MESSAGES } from "../constants/messages";
import { RateLimit } from "../rate-limit/rate-limit.guard";
import { success } from "../utils/api-response";
import { ApiResult } from "../utils/api-result.decorator";
import { CreateStationDto } from "./dto/create-station.dto";
import { DeletedStationDto, OwnStationDto, OwnStationsDto } from "./dto/responses.dto";
import { UpdateStationDto } from "./dto/update-station.dto";
import { toStationDto } from "./station.mapper";
import { StationsService } from "./stations.service";

/** An owner's own stations. That the account is an owner's is checked in the service, which says so in its own words. */
@ApiCookieAuth()
@ApiTags("Stations")
@UseGuards(AuthGuard)
@Controller("stations")
export class StationsController {
  constructor(private readonly stationsService: StationsService) {}

  /** The signed-in owner's own stations only. */
  @ApiResult(HttpStatus.OK, OwnStationsDto)
  @Get()
  async list(@CurrentUser() me: JwtPayload) {
    return success<OwnStationsDto>(STATION_MESSAGES.FETCHED, { stations: (await this.stationsService.listMine(me.userId)).map(toStationDto) });
  }

  @ApiResult(HttpStatus.CREATED, OwnStationDto)
  @RateLimit(STATION_CREATES)
  @Post()
  async create(@CurrentUser() me: JwtPayload, @Body() data: CreateStationDto) {
    return success<OwnStationDto>(STATION_MESSAGES.CREATED, { station: toStationDto(await this.stationsService.addStation(me.userId, data)) });
  }

  /** Availability and the price change at once. Anything else sends the station back for review. */
  @ApiResult(HttpStatus.OK, OwnStationDto)
  @RateLimit(STATION_UPDATES)
  @Patch(":id")
  async update(@CurrentUser() me: JwtPayload, @Param("id") id: string, @Body() data: UpdateStationDto) {
    return success<OwnStationDto>(STATION_MESSAGES.UPDATED, { station: toStationDto(await this.stationsService.updateStation(me.userId, id, data)) });
  }

  @ApiResult(HttpStatus.OK, DeletedStationDto)
  @RateLimit(STATION_DELETES)
  @Delete(":id")
  async remove(@CurrentUser() me: JwtPayload, @Param("id") id: string) {
    return success<DeletedStationDto>(STATION_MESSAGES.DELETED, { id: await this.stationsService.deleteStation(me.userId, id) });
  }

  /** Sends a station that needs correction back to the admins. */
  @ApiResult(HttpStatus.OK, OwnStationDto)
  @RateLimit(STATION_RESUBMITS)
  @HttpCode(HttpStatus.OK)
  @Post(":id/resubmit")
  async resubmit(@CurrentUser() me: JwtPayload, @Param("id") id: string) {
    return success<OwnStationDto>(STATION_MESSAGES.RESUBMITTED, { station: toStationDto(await this.stationsService.resubmitStation(me.userId, id)) });
  }
}
