/*
 * Asks another service for one operation: POST /internal/<service>/<operation> with its arguments as Extended JSON, so ids
 * and times arrive as ids and times.
 *
 * Three kinds of failure. The booking steps treat the first as final and the other two alike:
 *  - the operation refused (not enough money): an AppError, as final as if it had happened here;
 *  - the operation broke over there: an Error carrying that service's description of it, as if it had broken here;
 *  - no answer, or a broken one: CoreUnavailableError. The operation may or may not have happened, so anything held is
 *    kept and the request or the sweep repeats it, which is safe (every operation is keyed).
 */
import { EJSON } from "bson";
import { SERVICE_KEY_HEADER } from "../constants/routes";
import { AppError } from "../utils/app-error";
import { traceHeaders } from "../utils/trace-context";

const TIMEOUT_MS = 10_000;

export class CoreUnavailableError extends Error {
  constructor(reason: string, who = "other service") {
    super(`The ${who} did not answer: ${reason}`);
    this.name = "CoreUnavailableError";
  }
}

interface Answer {
  ok: boolean;
  result?: unknown;
  error?: { status: number; code?: string; message: string };
  fault?: { name: string; codeName?: string; code?: number; message: string };
}

export class OperationClient {
  constructor(
    /** Who answers, for the error when nobody does. */
    private readonly who: string,
    private readonly url: (operation: string) => string,
    private readonly serviceKey: string,
  ) {}

  async call<T>(operation: string, ...args: unknown[]): Promise<T> {
    // Numbered, not a list: an argument left out stays left out, where a list would turn it into null.
    const text = await this.send(this.url(operation), { count: args.length, args: Object.fromEntries(args.map((a, i) => [String(i), a])) });
    let answer: Answer;
    try {
      answer = EJSON.parse(text, { relaxed: true }) as Answer;
    } catch {
      throw new CoreUnavailableError("unreadable answer", this.who);
    }
    if (!answer.ok) {
      if (answer.fault) {
        const { message, ...rest } = answer.fault;
        throw Object.assign(new Error(message), rest);
      }
      if (!answer.error) throw new CoreUnavailableError("unexpected answer", this.who);
      throw new AppError(answer.error.message, answer.error.status, answer.error.code);
    }
    return answer.result as T;
  }

  private async send(url: string, body: Record<string, unknown>): Promise<string> {
    let res: Response;
    try {
      res = await fetch(url, {
        method: "POST",
        headers: { ...traceHeaders(), "content-type": "application/json", [SERVICE_KEY_HEADER]: this.serviceKey },
        // Without ignoreUndefined an argument left undefined would arrive as null, and skip its default.
        body: EJSON.stringify(body, { relaxed: true, ignoreUndefined: true }),
        signal: AbortSignal.timeout(TIMEOUT_MS),
      });
    } catch (e) {
      throw new CoreUnavailableError((e as Error).name, this.who);
    }
    if (!res.ok) throw new CoreUnavailableError(`status ${res.status}`, this.who);
    return await res.text();
  }
}
