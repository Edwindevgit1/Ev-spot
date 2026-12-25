import { Controller, Header, HttpCode, HttpStatus, Param, Post, Req, UseGuards } from "@nestjs/common";
import { ApiBody, ApiOkResponse, ApiParam, ApiSecurity, ApiTags } from "@nestjs/swagger";
import { EJSON } from "bson";
import type { Request } from "express";
import { ServiceKeyGuard } from "../auth/service-key.guard";
import { ERROR_CODES } from "../constants/error-codes";
import { COMMON_MESSAGES } from "../constants/messages";
import { AppError } from "../utils/app-error";
import { ReportingOperationsService } from "./reporting-operations.service";

/** No operation takes more arguments than this. */
const MAX_ARGS = 8;

const invalid = () => new AppError(COMMON_MESSAGES.VALIDATION_FAILED, HttpStatus.BAD_REQUEST, ERROR_CODES.VALIDATION);
const decoded = (body: unknown): { count?: unknown; args?: Record<string, unknown> } => {
  try {
    return EJSON.deserialize((body ?? {}) as Record<string, unknown>, { relaxed: true });
  } catch {
    throw invalid();
  }
};

/** For the payment service. Guarded by the internal service key, not by a session. */
@ApiSecurity("service-key")
@ApiTags("Internal")
@UseGuards(ServiceKeyGuard)
@Controller("internal/booking")
export class InternalBookingController {
  constructor(private readonly reportingOperationsService: ReportingOperationsService) {}

  /** One read of bookings and walk-ins, with its arguments. Both travel as Extended JSON, so ids and times arrive as they are. */
  @ApiParam({ name: "operation", type: String, example: "dashboard.figures" })
  @ApiBody({
    schema: { type: "object", required: ["count", "args"], properties: { count: { type: "integer", maximum: MAX_ARGS }, args: { type: "object", description: 'By number: { "0": ..., "1": ... }' } } },
  })
  @ApiOkResponse({ description: "Extended JSON: { ok: true, result }" })
  @HttpCode(HttpStatus.OK)
  @Header("Content-Type", "application/json")
  @Post(":operation")
  async run(@Param("operation") name: string, @Req() request: Request): Promise<string> {
    const operation = this.reportingOperationsService.find(name);
    if (!operation) throw new AppError(COMMON_MESSAGES.NOT_FOUND, HttpStatus.NOT_FOUND, ERROR_CODES.NOT_FOUND);
    const { count, args } = decoded(request.body);
    if (!Number.isInteger(count) || (count as number) < 0 || (count as number) > MAX_ARGS || !args || typeof args !== "object") throw invalid();
    const result = await operation(...Array.from({ length: count as number }, (_, i) => args[String(i)]));
    return EJSON.stringify({ ok: true, result }, { relaxed: true, ignoreUndefined: true });
  }
}
