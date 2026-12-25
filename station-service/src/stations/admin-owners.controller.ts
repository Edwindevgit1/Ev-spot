import { Controller, Get, HttpStatus, Param, UseGuards } from "@nestjs/common";
import { ApiCookieAuth, ApiTags } from "@nestjs/swagger";
import { AuthGuard } from "../auth/auth.guard";
import { STATION_MESSAGES } from "../constants/messages";
import { Roles } from "../roles/roles.decorator";
import { RolesGuard } from "../roles/roles.guard";
import { success } from "../utils/api-response";
import { ApiResult } from "../utils/api-result.decorator";
import { OwnerDetailDto } from "./dto/responses.dto";
import { toStationDto } from "./station.mapper";
import { StationsService } from "./stations.service";

@ApiCookieAuth()
@ApiTags("Admin: stations")
@Roles("admin")
@UseGuards(AuthGuard, RolesGuard)
@Controller("admin/owners")
export class AdminOwnersController {
  constructor(private readonly stationsService: StationsService) {}

  /** One station owner with their own details and every station they listed. */
  @ApiResult(HttpStatus.OK, OwnerDetailDto)
  @Get(":id")
  async get(@Param("id") id: string) {
    const { owner, stations } = await this.stationsService.getOwnerDetail(id);
    return success<OwnerDetailDto>(STATION_MESSAGES.FETCHED, {
      owner: {
        id: owner.id,
        name: owner.name,
        email: owner.email,
        ...(owner.phone ? { phone: owner.phone } : {}),
        ownerStatus: owner.ownerStatus ?? "pending",
        blocked: !!owner.blocked,
        createdAt: owner.createdAt,
      },
      stations: stations.map(toStationDto),
    });
  }
}
