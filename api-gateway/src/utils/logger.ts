import pino, { type DestinationStream, type Logger } from "pino";
import type { Env } from "../config/env.ts";

export type { Logger } from "pino";

/** Never the headers, cookies, query or body of a request: only what middlewares/requestLog.ts picks. */
export const createLogger = (env: Pick<Env, "APP_ENV" | "LOG_LEVEL">, destination?: DestinationStream): Logger => {
  const options = { level: env.LOG_LEVEL, base: { service: "ev-spot-api-gateway" }, timestamp: pino.stdTimeFunctions.isoTime };
  if (destination) return pino(options, destination);
  // Readable lines in development. Everywhere else JSON, one object per line, for log collectors.
  if (env.APP_ENV !== "development") return pino(options);
  return pino({ ...options, transport: { target: "pino-pretty", options: { colorize: true, translateTime: "SYS:standard", ignore: "pid,hostname,service" } } });
};
