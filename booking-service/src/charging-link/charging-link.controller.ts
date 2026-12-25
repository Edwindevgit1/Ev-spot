import { Body, Controller, Get, HttpStatus, Post, UseGuards } from "@nestjs/common";
import { ApiQuery, ApiSecurity, ApiTags } from "@nestjs/swagger";
import { ServiceKeyGuard } from "../auth/service-key.guard";
import { success } from "../utils/api-response";
import { ApiResult } from "../utils/api-result.decorator";
import { QueryFields } from "../utils/query-fields.decorator";
import { ChargingLinkService } from "./charging-link.service";
import { ChargerSessionQueryDto, ChargerSessionWrapperDto, EnergyAnswerDto, SessionEnergyDto } from "./dto/charging-link.dto";

/** For the charging service. */
@ApiSecurity("service-key")
@ApiTags("Internal")
@UseGuards(ServiceKeyGuard)
@Controller("internal/charging")
export class ChargingLinkController {
  constructor(private readonly chargingLinkService: ChargingLinkService) {}

  /** The session charging on this charger now. */
  @ApiResult(HttpStatus.OK, ChargerSessionWrapperDto)
  @ApiQuery({ type: ChargerSessionQueryDto })
  @Get("session")
  async session(@QueryFields() { stationId, chargerIndex }: ChargerSessionQueryDto) {
    return success<ChargerSessionWrapperDto>("Session on the charger.", { session: await this.chargingLinkService.sessionOnCharger(stationId, chargerIndex) });
  }

  /** Finishes a session with the energy its charger measured. Safe to repeat. */
  @ApiResult(HttpStatus.OK, EnergyAnswerDto)
  @Post("energy")
  async energy(@Body() { kind, id, consumedKwh }: SessionEnergyDto) {
    return success<EnergyAnswerDto>("Energy reading handled.", await this.chargingLinkService.recordEnergy(kind, id, consumedKwh));
  }
}
