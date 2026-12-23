/*
 * POST /internal/subscription/<operation> with its arguments. Values travel as Extended JSON, so ids and times arrive as ids and
 * times. A refusal is part of the answer, with its status: the caller must tell it apart from a call
 * that failed, which it repeats.
 */
import mongoose from "mongoose";
import { NextResponse } from "next/server";
import { ERROR_CODES } from "../constants/errorCodes";
import { COMMON_MESSAGES } from "../constants/messages";
import { StatusCode } from "../constants/statusCode";
import { AppError } from "../errors/AppError";
import type { IHttpRequest } from "../interfaces/common/IHttpRequest";
import { plain, type SubscriptionOperation } from "../services/internal/subscriptionOperations";
import { failureReason } from "../utils/failureReason";
import { Logger } from "../utils/logger";

const { EJSON } = mongoose.mongo.BSON;
/** No operation takes more arguments than this. */
const MAX_ARGS = 8;

const invalid = () => new AppError(COMMON_MESSAGES.VALIDATION_FAILED, StatusCode.BAD_REQUEST, ERROR_CODES.VALIDATION);
const decoded = (body: unknown): { count?: unknown; args?: Record<string, unknown> } => {
  try {
    return EJSON.deserialize((body ?? {}) as Record<string, unknown>, { relaxed: true });
  } catch {
    throw invalid();
  }
};

/** What broke, without any data. The caller records it against what it was doing, for the operator. */
function faultOf(operation: string, e: unknown) {
  Logger.error("A subscription operation failed", { operation, err: e });
  const { name, codeName, code } = (e ?? {}) as { name?: string; codeName?: string; code?: unknown };
  const reason = failureReason(e);
  return { name: name ?? "Error", ...(codeName ? { codeName } : {}), ...(typeof code === "number" ? { code } : {}), message: reason.slice(reason.indexOf(": ") + 2) };
}

export class InternalSubscriptionController {
  constructor(private _operations: ReadonlyMap<string, SubscriptionOperation>) {}

  run = async (req: IHttpRequest): Promise<NextResponse> => {
    const name = req.params.operation ?? "";
    const operation = this._operations.get(name);
    if (!operation) throw new AppError(COMMON_MESSAGES.NOT_FOUND, StatusCode.NOT_FOUND, ERROR_CODES.NOT_FOUND);
    const { count, args } = decoded(req.body);
    if (!Number.isInteger(count) || (count as number) < 0 || (count as number) > MAX_ARGS || !args || typeof args !== "object") throw invalid();
    let answer: Record<string, unknown>;
    try {
      // Numbered, not a list: an argument left out stays left out, where a list would turn it into null.
      answer = { ok: true, result: plain(await operation(...Array.from({ length: count as number }, (_, i) => args[String(i)]))) };
    } catch (e) {
      if (e instanceof AppError) answer = { ok: false, error: { status: e.statusCode, code: e.code, message: e.message } };
      else answer = { ok: false, fault: faultOf(name, e) };
    }
    return new NextResponse(EJSON.stringify(answer, { relaxed: true, ignoreUndefined: true }), { status: StatusCode.OK, headers: { "content-type": "application/json" } });
  };
}
