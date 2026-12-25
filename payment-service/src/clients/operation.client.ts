/*
 * Asks another service for one operation: POST /internal/<service>/<operation> with its arguments as Extended JSON, so
 * ids and times arrive as ids and times.
 */
import { HttpStatus, Logger } from "@nestjs/common";
import mongoose from "mongoose";
import { ERROR_CODES } from "../constants/error-codes";
import { AUTH_MESSAGES } from "../constants/messages";
import { SERVICE_KEY_HEADER } from "../constants/routes";
import { AppError } from "../utils/app-error";
import { traceHeaders } from "../utils/trace-context";

const { EJSON } = mongoose.mongo.BSON;
const READ_TIMEOUT_MS = 30_000;
const MONEY_TIMEOUT_MS = 10_000;

interface Answer {
  ok: boolean;
  result?: unknown;
  error?: { status: number; code?: string; message: string };
  fault?: { name: string; codeName?: string; code?: number; message: string };
}

/** Only what says nothing of the data: a status, or the error's name. */
const reasonOf = (e: unknown): string => ((e as Error).message.startsWith("status ") ? (e as Error).message : (e as Error).name);

export class OperationClient {
  private readonly logger = new Logger(OperationClient.name);

  constructor(
    private readonly url: (operation: string) => string,
    private readonly serviceKey: string,
  ) {}

  /** For reads only: anything that goes wrong is "not available". */
  async ask<T>(operation: string, ...args: unknown[]): Promise<T> {
    try {
      const answer = await this.post(operation, args, READ_TIMEOUT_MS);
      if (!answer.ok) throw new Error("refused");
      return answer.result as T;
    } catch (e) {
      this.logger.warn("Another service did not answer", { operation, reason: reasonOf(e) });
      throw new AppError(AUTH_MESSAGES.UPSTREAM_UNAVAILABLE, HttpStatus.SERVICE_UNAVAILABLE, ERROR_CODES.UPSTREAM_UNAVAILABLE);
    }
  }

  /**
   * For money and plans, where it matters what went wrong:
   *  - the operation refused (not enough money, a price that changed): an AppError, as final as if it had happened here;
   *  - the operation broke there: an Error carrying the other service's description of it;
   *  - no answer, or a broken one: `Unavailable`. The operation may or may not have happened; every write is keyed, so
   *    repeating it is safe.
   */
  async run<T>(Unavailable: new (reason: string) => Error, operation: string, ...args: unknown[]): Promise<T> {
    let answer: Answer;
    try {
      answer = await this.post(operation, args, MONEY_TIMEOUT_MS);
    } catch (e) {
      throw new Unavailable(reasonOf(e));
    }
    if (!answer.ok) {
      if (answer.fault) {
        const { message, ...rest } = answer.fault;
        throw Object.assign(new Error(message), rest);
      }
      if (!answer.error) throw new Unavailable("unexpected answer");
      throw new AppError(answer.error.message, answer.error.status, answer.error.code);
    }
    return answer.result as T;
  }

  private async post(operation: string, args: unknown[], timeoutMs: number): Promise<Answer> {
    const res = await fetch(this.url(operation), {
      method: "POST",
      headers: { ...traceHeaders(), "content-type": "application/json", [SERVICE_KEY_HEADER]: this.serviceKey },
      // Numbered, not a list, and undefined left out: an argument not given stays not given, and keeps its default there.
      body: EJSON.stringify({ count: args.length, args: Object.fromEntries(args.map((a, i) => [String(i), a])) }, { relaxed: true, ignoreUndefined: true }),
      signal: AbortSignal.timeout(timeoutMs),
    });
    if (!res.ok) throw new Error(`status ${res.status}`);
    return EJSON.parse(await res.text(), { relaxed: true }) as Answer;
  }
}
