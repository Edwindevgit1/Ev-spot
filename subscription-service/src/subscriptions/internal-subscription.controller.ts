import { Controller, Header, HttpCode, HttpStatus, Logger, Param, Post, Req, UseGuards } from "@nestjs/common";
import { ApiBody, ApiOkResponse, ApiParam, ApiSecurity, ApiTags } from "@nestjs/swagger";
import { EJSON } from "bson";
import type { Request } from "express";
import { ServiceKeyGuard } from "../auth/service-key.guard";
import { ERROR_CODES } from "../constants/error-codes";
import { COMMON_MESSAGES } from "../constants/messages";
import { ImportGateGuard } from "../legacy-import/import-gate.guard";
import { AppError } from "../utils/app-error";
import { failureReason } from "../utils/failure-reason";
import { plain, SubscriptionOperationsService } from "./subscription-operations.service";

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

/** For the payment, booking and station services. Guarded by the internal service key, not by a session. */
@ApiSecurity("service-key")
@ApiTags("Internal")
@UseGuards(ServiceKeyGuard, ImportGateGuard)
@Controller("internal/subscription")
export class InternalSubscriptionController {
  private readonly logger = new Logger(InternalSubscriptionController.name);

  constructor(private readonly subscriptionOperationsService: SubscriptionOperationsService) {}

  /**
   * One operation with its arguments. Values travel as Extended JSON, so ids and times arrive as ids and times. A refusal is
   * part of the answer, with its status: the caller must tell it apart from a call that failed, which it repeats.
   */
  @ApiParam({ name: "operation", type: String, example: "subscriptions.liveOwners" })
  @ApiBody({
    schema: { type: "object", required: ["count", "args"], properties: { count: { type: "integer", maximum: MAX_ARGS }, args: { type: "object", description: 'By number: { "0": ..., "1": ... }' } } },
  })
  @ApiOkResponse({ description: "Extended JSON: { ok: true, result }, { ok: false, error: { status, code, message } } or { ok: false, fault: { name, message } }" })
  @HttpCode(HttpStatus.OK)
  @Header("Content-Type", "application/json")
  @Post(":operation")
  async run(@Param("operation") name: string, @Req() request: Request): Promise<string> {
    const operation = this.subscriptionOperationsService.find(name);
    if (!operation) throw new AppError(COMMON_MESSAGES.NOT_FOUND, HttpStatus.NOT_FOUND, ERROR_CODES.NOT_FOUND);
    const { count, args } = decoded(request.body);
    if (!Number.isInteger(count) || (count as number) < 0 || (count as number) > MAX_ARGS || !args || typeof args !== "object") throw invalid();
    let answer: Record<string, unknown>;
    try {
      // Numbered, not a list: an argument left out stays left out, where a list would turn it into null.
      answer = { ok: true, result: plain(await operation(...Array.from({ length: count as number }, (_, i) => args[String(i)]))) };
    } catch (e) {
      if (e instanceof AppError) answer = { ok: false, error: { status: e.statusCode, code: e.code, message: e.message } };
      else answer = { ok: false, fault: this.faultOf(name, e) };
    }
    return EJSON.stringify(answer, { relaxed: true, ignoreUndefined: true });
  }

  /** What broke, without any data. The caller records it against what it was doing, for the operator. */
  private faultOf(operation: string, e: unknown) {
    this.logger.error("A subscription operation failed", { operation, err: e });
    const { name, codeName, code } = (e ?? {}) as { name?: string; codeName?: string; code?: unknown };
    const reason = failureReason(e);
    return { name: name ?? "Error", ...(codeName ? { codeName } : {}), ...(typeof code === "number" ? { code } : {}), message: reason.slice(reason.indexOf(": ") + 2) };
  }
}
