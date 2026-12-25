import { Body, Controller, HttpStatus, Post, UseGuards } from "@nestjs/common";
import { ApiSecurity, ApiTags } from "@nestjs/swagger";
import { ChargerGuard } from "../chargers/charger.guard";
import { CurrentCharger } from "../chargers/current-charger.decorator";
import type { ChargerIdentity } from "../chargers/domain/charger";
import { CHARGER_REPORTS } from "../constants/limits";
import { CHARGING_MESSAGES as M } from "../constants/messages";
import { RateLimit } from "../rate-limit/rate-limit.guard";
import { success } from "../utils/api-response";
import { ApiResult } from "../utils/api-result.decorator";
import { toChargingRecordDto } from "./charging.mapper";
import { ChargingService } from "./charging.service";
import { ReportedRecordDto } from "./dto/charging-record.dto";
import { MeterReadingDto, ProgressReadingDto } from "./dto/meter-reading.dto";

/** What a registered charger sends. Guarded by its key, not by a session. */
@ApiSecurity("charger-key")
@ApiTags("Charger")
@UseGuards(ChargerGuard)
@Controller("charger")
export class ChargerController {
  constructor(private readonly chargingService: ChargingService) {}

  /** Charging begins. The station must have started a session on this charger. */
  @ApiResult(HttpStatus.OK, ReportedRecordDto)
  @RateLimit(CHARGER_REPORTS)
  @Post("start")
  async start(@CurrentCharger() charger: ChargerIdentity, @Body() reading: MeterReadingDto) {
    return success<ReportedRecordDto>(M.STARTED, { record: toChargingRecordDto(await this.chargingService.start(charger, reading)) });
  }

  /** A reading on the way, as often as progress should move. */
  @ApiResult(HttpStatus.OK, ReportedRecordDto)
  @RateLimit(CHARGER_REPORTS)
  @Post("meter")
  async meter(@CurrentCharger() charger: ChargerIdentity, @Body() reading: ProgressReadingDto) {
    return success<ReportedRecordDto>(M.READING, { record: toChargingRecordDto(await this.chargingService.meter(charger, reading)) });
  }

  /** Charging ends. The energy goes to the booking service. */
  @ApiResult(HttpStatus.OK, ReportedRecordDto)
  @RateLimit(CHARGER_REPORTS)
  @Post("stop")
  async stop(@CurrentCharger() charger: ChargerIdentity, @Body() reading: MeterReadingDto) {
    return success<ReportedRecordDto>(M.STOPPED, { record: toChargingRecordDto(await this.chargingService.stop(charger, reading)) });
  }
}
