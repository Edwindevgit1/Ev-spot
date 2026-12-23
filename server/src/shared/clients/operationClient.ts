/*
 * Another EV Spot service, as this server calls it. Each call is one operation: POST /internal/<service>/<operation> with
 * its arguments as Extended JSON, so ids and times arrive as ids and times.
 *
 * Three kinds of failure:
 *  - the operation refused (not enough money): an AppError, as final as if it had happened here;
 *  - the operation broke there: an Error carrying that service's description of it;
 *  - no answer, or a broken one: ServiceUnavailableError. The operation may or may not have happened; every write is keyed,
 *    so repeating it is safe.
 */
import mongoose from "mongoose";
import { SERVICE_KEY_HEADER } from "../constants/routes.js";
import { AppError } from "../errors/AppError.js";

const { EJSON } = mongoose.mongo.BSON;

/** Another service did not answer. The browser is told 503: see errorMiddleware. */
export class ServiceUnavailableError extends Error {
  constructor(service: string, reason: string) {
    super(`The ${service} service did not answer: ${reason}`);
    this.name = "ServiceUnavailableError";
  }
}

interface Answer {
  ok: boolean;
  result?: unknown;
  error?: { status: number; code?: ConstructorParameters<typeof AppError>[2]; message: string };
  fault?: { name: string; codeName?: string; code?: number; message: string };
}

export abstract class OperationClient {
  constructor(
    private _service: "wallet" | "payment" | "subscription",
    private _baseUrl: string,
    private _serviceKey: string,
    private _timeoutMs = 10_000,
  ) {}

  protected async call<T>(operation: string, ...args: unknown[]): Promise<T> {
    let answer: Answer;
    try {
      const res = await fetch(`${this._baseUrl}/internal/${this._service}/${operation}`, {
        method: "POST",
        headers: { "content-type": "application/json", [SERVICE_KEY_HEADER]: this._serviceKey },
        // Numbered, not a list, and undefined left out: an argument not given stays not given, and keeps its default there.
        body: EJSON.stringify({ count: args.length, args: Object.fromEntries(args.map((a, i) => [String(i), a])) }, { relaxed: true, ignoreUndefined: true }),
        signal: AbortSignal.timeout(this._timeoutMs),
      });
      if (!res.ok) throw new Error(`status ${res.status}`);
      answer = EJSON.parse(await res.text(), { relaxed: true }) as Answer;
    } catch (e) {
      throw this.unavailable((e as Error).message.startsWith("status ") ? (e as Error).message : (e as Error).name);
    }
    if (!answer.ok) {
      if (answer.fault) {
        const { message, ...rest } = answer.fault;
        throw Object.assign(new Error(message), rest);
      }
      if (!answer.error) throw this.unavailable("unexpected answer");
      throw new AppError(answer.error.message, answer.error.status, answer.error.code);
    }
    return answer.result as T;
  }

  private unavailable(reason: string): ServiceUnavailableError {
    return new ServiceUnavailableError(this._service, reason);
  }
}
