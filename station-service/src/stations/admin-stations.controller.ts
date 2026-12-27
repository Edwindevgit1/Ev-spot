import { Body, Controller, Get, HttpStatus, Param, Patch, Query, UseGuards } from "@nestjs/common";
import { ApiCookieAuth, ApiTags } from "@nestjs/swagger";
import { AuthGuard } from "../auth/auth.guard";
import { STATION_BLOCKS, STATION_REVIEWS, STATION_UNBLOCKS } from "../constants/limits";
import { STATION_MESSAGES } from "../constants/messages";
import { RateLimit } from "../rate-limit/rate-limit.guard";
import { Roles } from "../roles/roles.decorator";
import { RolesGuard } from "../roles/roles.guard";
import { type ApiResponseBody, success } from "../utils/api-response";
import { ApiResult } from "../utils/api-result.decorator";
import { BlockStationDto } from "./dto/block-station.dto";
import { DecideChangeDto } from "./dto/decide-change.dto";
import { ReviewedStationDto, ReviewQueueDto } from "./dto/responses.dto";
import { ReviewQueueQueryDto } from "./dto/review-queue-query.dto";
import { ReviewStationDto } from "./dto/review-station.dto";
import { toAdminStationDto } from "./station.mapper";
import { StationsService, type StationWithOwner } from "./stations.service";

/** The admin's review page shows each answer as it is, so it gets the whole admin view: owner and history included. */
const reviewed = (message: string, { station, owner }: StationWithOwner): ApiResponseBody<ReviewedStationDto> => success(message, { station: toAdminStationDto(station, owner) });

@ApiCookieAuth()
@ApiTags("Admin: stations")
@Roles("admin")
@UseGuards(AuthGuard, RolesGuard)
@Controller("admin/stations")
export class AdminStationsController {
  constructor(private readonly stationsService: StationsService) {}

  /** Station profiles awaiting or past review. `?status=` filters them. */
  @ApiResult(HttpStatus.OK, ReviewQueueDto)
  @Get()
  async list(@Query() { status }: ReviewQueueQueryDto) {
    const rows = await this.stationsService.listForReview(status);
    return success<ReviewQueueDto>(STATION_MESSAGES.FETCHED, { stations: rows.map((r) => toAdminStationDto(r.station, r.owner)) });
  }

  /** One station for the review detail page. */
  @ApiResult(HttpStatus.OK, ReviewedStationDto)
  @Get(":id")
  async get(@Param("id") id: string) {
    return reviewed(STATION_MESSAGES.FETCHED, await this.stationsService.getForReview(id));
  }

  @ApiResult(HttpStatus.OK, ReviewedStationDto)
  @RateLimit(STATION_REVIEWS)
  @Patch(":id/review")
  async review(@Param("id") id: string, @Body() data: ReviewStationDto) {
    return reviewed(STATION_MESSAGES.REVIEWED, await this.stationsService.reviewStation(id, data));
  }

  /** Approves or rejects an owner's edit to an approved station. */
  @ApiResult(HttpStatus.OK, ReviewedStationDto)
  @RateLimit(STATION_REVIEWS)
  @Patch(":id/changes")
  async decideChange(@Param("id") id: string, @Body() data: DecideChangeDto) {
    return reviewed(STATION_MESSAGES.REVIEWED, await this.stationsService.decideChange(id, data));
  }

  @ApiResult(HttpStatus.OK, ReviewedStationDto)
  @RateLimit(STATION_BLOCKS)
  @Patch(":id/block")
  async block(@Param("id") id: string, @Body() { reason }: BlockStationDto) {
    return reviewed(STATION_MESSAGES.BLOCKED, await this.stationsService.setBlocked(id, true, reason));
  }

  @ApiResult(HttpStatus.OK, ReviewedStationDto)
  @RateLimit(STATION_UNBLOCKS)
  @Patch(":id/unblock")
  async unblock(@Param("id") id: string) {
    return reviewed(STATION_MESSAGES.UNBLOCKED, await this.stationsService.setBlocked(id, false));
  }
}
