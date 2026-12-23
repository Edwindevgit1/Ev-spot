import type { Request, Response } from "express";
import mongoose from "mongoose";
import { ERROR_CODES } from "../../../shared/constants/errorCodes.js";
import { COMMON_MESSAGES } from "../../../shared/constants/messages.js";
import { StatusCode } from "../../../shared/constants/statusCode.js";
import { ServiceUnavailableError } from "../../../shared/clients/operationClient.js";
import { AppError } from "../../../shared/errors/AppError.js";
import { catchAsync } from "../../../shared/utils/catchAsync.js";
import { Logger } from "../../../shared/utils/logger.js";
import { failureReason } from "../../../shared/utils/sweepFailure.js";
import { ResponseHelper } from "../../../shared/utils/ResponseHelper.js";
import { type CoreOperation, plain } from "../services/coreOperations.js";
import { isSessionKind, storeSessionCopy } from "../services/sessionCopy.service.js";

const { EJSON } = mongoose.mongo.BSON;

const invalid = () => new AppError(COMMON_MESSAGES.VALIDATION_FAILED, StatusCode.BAD_REQUEST, ERROR_CODES.VALIDATION);
/** The request's Extended JSON, with ids and times as ids and times again. */
const decoded = (body: unknown): Record<string, unknown> => {
  try {
    return EJSON.deserialize((body ?? {}) as Record<string, unknown>, { relaxed: true });
  } catch {
    throw invalid();
  }
};

/**
 * What broke, without any data: the error's name, its database code and its message with values removed (see
 * failureReason). The booking service records it against what it was doing, for the operator.
 */
function faultOf(operation: unknown, e: unknown) {
  Logger.error("An operation for the booking service failed", { operation: String(operation), err: e });
  const { name, codeName, code } = (e ?? {}) as { name?: string; codeName?: string; code?: unknown };
  const reason = failureReason(e);
  return { name: name ?? "Error", ...(codeName ? { codeName } : {}), ...(typeof code === "number" ? { code } : {}), message: reason.slice(reason.indexOf(": ") + 2) };
}

/** Behind internalServiceOnly. Answers are Extended JSON, so ids and times arrive as they are. */
export class BookingLinkController {
  constructor(private _operations: ReadonlyMap<string, CoreOperation>) {}

  /**
   * One operation. A refusal (not enough money) is part of the answer, with its status: the booking service must tell it
   * apart from a call that failed, which it repeats.
   */
  run = catchAsync(async (req: Request, res: Response): Promise<void> => {
    const operation = this._operations.get(String(req.params.operation));
    if (!operation) throw new AppError(COMMON_MESSAGES.NOT_FOUND, StatusCode.NOT_FOUND, ERROR_CODES.NOT_FOUND);
    const { count, args } = decoded(req.body) as { count?: unknown; args?: Record<string, unknown> };
    if (!Number.isInteger(count) || (count as number) < 0 || (count as number) > 8 || !args || typeof args !== "object") throw invalid();
    let answer: Record<string, unknown>;
    try {
      answer = { ok: true, result: plain(await operation(...Array.from({ length: count as number }, (_, i) => args[String(i)]))) };
    } catch (e) {
      // A service this one asked did not answer: neither did this one, so the caller tries again (503).
      if (e instanceof ServiceUnavailableError) throw e;
      if (e instanceof AppError) answer = { ok: false, error: { status: e.statusCode, code: e.code, message: e.message } };
      else answer = { ok: false, fault: faultOf(req.params.operation, e) };
    }
    res
      .status(StatusCode.OK)
      .type("application/json")
      .send(EJSON.stringify(answer, { relaxed: true, ignoreUndefined: true }));
  });

  copy = catchAsync(async (req: Request, res: Response): Promise<void> => {
    const { kind, record } = decoded(req.body) as { kind?: unknown; record?: { _id?: unknown; mirrorVersion?: unknown } };
    if (!isSessionKind(kind) || !(record?._id instanceof mongoose.mongo.ObjectId) || !Number.isInteger(record.mirrorVersion)) throw invalid();
    const stored = await storeSessionCopy(kind, record as never);
    ResponseHelper.success<{ stored: boolean }>(res, StatusCode.OK, "Copy received.", { stored });
  });
}
