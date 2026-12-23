import mongoose from "mongoose";
import type { IHttpRequest } from "@/interfaces/common/IHttpRequest";
import type { ReportingOperation } from "@/modules/reporting/reporting.operations";
import { ERROR_CODES } from "@/shared/constants/errorCodes";
import { COMMON_MESSAGES } from "@/shared/constants/messages";
import { StatusCode } from "@/shared/constants/statusCode";
import { AppError } from "@/shared/errors/AppError";

const { EJSON } = mongoose.mongo.BSON;

const invalid = () => new AppError(COMMON_MESSAGES.VALIDATION_FAILED, StatusCode.BAD_REQUEST, ERROR_CODES.VALIDATION);

/** Behind the service key. Arguments and answers are Extended JSON, so ids and times arrive as they are. */
export class ReportingController {
  constructor(private _operations: ReadonlyMap<string, ReportingOperation>) {}

  run = async (req: IHttpRequest): Promise<Response> => {
    const operation = this._operations.get(req.params.operation!);
    if (!operation) throw new AppError(COMMON_MESSAGES.NOT_FOUND, StatusCode.NOT_FOUND, ERROR_CODES.NOT_FOUND);
    let decoded: { count?: unknown; args?: Record<string, unknown> };
    try {
      decoded = EJSON.deserialize((req.body ?? {}) as Record<string, unknown>, { relaxed: true });
    } catch {
      throw invalid();
    }
    const { count, args } = decoded;
    if (!Number.isInteger(count) || (count as number) < 0 || (count as number) > 8 || !args || typeof args !== "object") throw invalid();
    const result = await operation(...Array.from({ length: count as number }, (_, i) => args[String(i)]));
    return new Response(EJSON.stringify({ ok: true, result }, { relaxed: true, ignoreUndefined: true }), { status: StatusCode.OK, headers: { "content-type": "application/json" } });
  };
}
