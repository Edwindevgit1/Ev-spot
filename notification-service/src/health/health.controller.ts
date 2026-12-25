import { Controller, Get, HttpStatus, Res } from "@nestjs/common";
import { ApiOkResponse, ApiServiceUnavailableResponse, ApiTags } from "@nestjs/swagger";
import type { Response } from "express";
import { success } from "../utils/api-response";
import { HealthService } from "./health.service";

@ApiTags("Health")
@Controller()
export class HealthController {
  constructor(private readonly healthService: HealthService) {}

  /** Liveness: the process answers. A slow database must not get a healthy process restarted. */
  @ApiOkResponse({ description: "The process answers" })
  @Get("health")
  health() {
    return success("EV Spot notification service is live", { service: "ev-spot-notification-service", status: "ok" });
  }

  /** Readiness: it can also do its work. */
  @ApiOkResponse({ description: "It can do its work" })
  @ApiServiceUnavailableResponse({ description: "Its database does not answer" })
  @Get("ready")
  async ready(@Res({ passthrough: true }) response: Response) {
    const up = await this.healthService.isDatabaseUp();
    response.status(up ? HttpStatus.OK : HttpStatus.SERVICE_UNAVAILABLE);
    return success(up ? "Ready" : "Not ready", { ready: up, checks: { database: { status: up ? "up" : "down" } } });
  }
}
