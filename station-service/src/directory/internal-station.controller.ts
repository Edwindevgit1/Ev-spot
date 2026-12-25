import { Controller, Header, HttpCode, HttpStatus, Param, Post, Req, UseGuards } from "@nestjs/common";
import { ApiBody, ApiOkResponse, ApiParam, ApiSecurity, ApiTags } from "@nestjs/swagger";
import type { Request } from "express";
import mongoose from "mongoose";
import { ServiceKeyGuard } from "../auth/service-key.guard";
import { ERROR_CODES } from "../constants/error-codes";
import { COMMON_MESSAGES } from "../constants/messages";
import { AppError } from "../utils/app-error";
import { StationOperationsService } from "./station-operations.service";

const { EJSON } = mongoose.mongo.BSON;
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

/** For the booking and payment services. Guarded by the internal service key, not by a session. */
@ApiSecurity("service-key")
@ApiTags("Internal")
@UseGuards(ServiceKeyGuard)
@Controller("internal/station")
export class InternalStationController {
  constructor(private readonly stationOperationsService: StationOperationsService) {}

  /** One operation with its arguments. Values travel as Extended JSON, so ids and times arrive as ids and times. */
  @ApiParam({ name: "operation", type: String, example: "stations.findApprovedById" })
  @ApiBody({
    schema: { type: "object", required: ["count", "args"], properties: { count: { type: "integer", maximum: MAX_ARGS }, args: { type: "object", description: 'By number: { "0": ..., "1": ... }' } } },
  })
  @ApiOkResponse({ description: "Extended JSON: { ok: true, result }" })
  @HttpCode(HttpStatus.OK)
  @Header("Content-Type", "application/json")
  @Post(":operation")
  async run(@Param("operation") name: string, @Req() request: Request): Promise<string> {
    const operation = this.stationOperationsService.find(name);
    if (!operation) throw new AppError(COMMON_MESSAGES.NOT_FOUND, HttpStatus.NOT_FOUND, ERROR_CODES.NOT_FOUND);
    const { count, args } = decoded(request.body);
    if (!Number.isInteger(count) || (count as number) < 0 || (count as number) > MAX_ARGS || !args || typeof args !== "object") throw invalid();
    // Numbered, not a list: an argument left out stays left out, where a list would turn it into null.
    const result = await operation(...Array.from({ length: count as number }, (_, i) => args[String(i)]));
    return EJSON.stringify({ ok: true, result }, { relaxed: true, ignoreUndefined: true });
  }
}
