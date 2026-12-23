/*
 * Asks another service for one operation: POST /internal/<service>/<operation> with its arguments as Extended JSON, so
 * ids and times arrive as ids and times. For reads only: anything that goes wrong is "not available".
 */
import mongoose from "mongoose";
import { ERROR_CODES } from "../../constants/errorCodes";
import { AUTH_MESSAGES } from "../../constants/messages";
import { SERVICE_KEY_HEADER } from "../../constants/routes";
import { StatusCode } from "../../constants/statusCode";
import { AppError } from "../../errors/AppError";
import { Logger } from "../../utils/logger";
import { traceHeaders } from "../../utils/traceContext";

const { EJSON } = mongoose.mongo.BSON;
const TIMEOUT_MS = 30_000;

export class OperationClient {
  constructor(
    private _url: (operation: string) => string,
    private _serviceKey: string,
  ) {}

  async ask<T>(operation: string, ...args: unknown[]): Promise<T> {
    try {
      const res = await fetch(this._url(operation), {
        method: "POST",
        headers: { ...traceHeaders(), "content-type": "application/json", [SERVICE_KEY_HEADER]: this._serviceKey },
        body: EJSON.stringify({ count: args.length, args: Object.fromEntries(args.map((a, i) => [String(i), a])) }, { relaxed: true, ignoreUndefined: true }),
        signal: AbortSignal.timeout(TIMEOUT_MS),
      });
      if (!res.ok) throw new Error(`status ${res.status}`);
      const answer = EJSON.parse(await res.text(), { relaxed: true }) as { ok?: boolean; result?: unknown };
      if (!answer.ok) throw new Error("refused");
      return answer.result as T;
    } catch (e) {
      Logger.warn("Another service did not answer", { operation, reason: (e as Error).message.startsWith("status ") ? (e as Error).message : (e as Error).name });
      throw new AppError(AUTH_MESSAGES.UPSTREAM_UNAVAILABLE, StatusCode.SERVICE_UNAVAILABLE, ERROR_CODES.UPSTREAM_UNAVAILABLE);
    }
  }
}
