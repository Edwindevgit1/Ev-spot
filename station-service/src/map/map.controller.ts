import { Controller, Get, HttpStatus, UseGuards } from "@nestjs/common";
import { ApiCookieAuth, ApiQuery, ApiTags } from "@nestjs/swagger";
import { AuthGuard } from "../auth/auth.guard";
import { RoutingClient } from "../clients/routing/routing.client";
import { MAP_ROUTES, MAP_STATIONS } from "../constants/limits";
import { MAP_MESSAGES, STATION_MESSAGES } from "../constants/messages";
import { StationDirectoryService } from "../directory/station-directory.service";
import { RateLimit } from "../rate-limit/rate-limit.guard";
import { PublicStationDto } from "../stations/dto/responses.dto";
import { toPublicStationDto } from "../stations/station.mapper";
import { success } from "../utils/api-response";
import { ApiResult } from "../utils/api-result.decorator";
import { QueryFields } from "../utils/query-fields.decorator";
import { BoxQueryDto, RouteQueryDto } from "./dto/queries.dto";
import { RouteDto } from "./dto/responses.dto";

/** The most stations one box answers, so a large box does not load the whole table. */
const BOX_LIMIT = 500;

@ApiCookieAuth()
@ApiTags("Map")
@UseGuards(AuthGuard)
@Controller("map")
export class MapController {
  constructor(
    private readonly stationDirectoryService: StationDirectoryService,
    private readonly routingClient: RoutingClient,
  ) {}

  /** Approved stations in a box. Signed-in only, like the rest of the map. */
  @ApiQuery({ type: BoxQueryDto })
  @ApiResult(HttpStatus.OK, [PublicStationDto])
  @RateLimit(MAP_STATIONS)
  @Get("stations")
  async stations(@QueryFields() { bbox }: BoxQueryDto) {
    const stations = await this.stationDirectoryService.findApprovedInBox(bbox, BOX_LIMIT);
    return success<PublicStationDto[]>(STATION_MESSAGES.FETCHED, stations.map(toPublicStationDto));
  }

  /** Directions between two points. */
  @ApiQuery({ type: RouteQueryDto })
  @ApiResult(HttpStatus.OK, RouteDto)
  @RateLimit(MAP_ROUTES)
  @Get("route")
  async route(@QueryFields() { from, to, mode }: RouteQueryDto) {
    return success<RouteDto>(MAP_MESSAGES.ROUTE_FOUND, await this.routingClient.getRoute(from, to, mode));
  }
}
