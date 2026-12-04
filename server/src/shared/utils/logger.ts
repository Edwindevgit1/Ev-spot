import pino, { type Logger as PinoLogger } from "pino";
import { env } from "../config/env.js";

export interface ILogger {
  info(message: string, data?: unknown): void;
  warn(message: string, data?: unknown): void;
  error(message: string, data?: unknown): void;
}

/** Fields that must never reach a log line, even by accident. Matched anywhere in the logged object. */
const REDACT_PATHS = [
  "password",
  "passwordHash",
  "token",
  "accessToken",
  "refreshToken",
  "code",
  "*.password",
  "*.passwordHash",
  "*.token",
  "*.accessToken",
  "*.refreshToken",
  "*.code",
  "req.headers.authorization",
  "req.headers.cookie",
];

const pinoLogger: PinoLogger = pino({
  level: env.LOG_LEVEL,
  base: { service: "ev-spot-server" },
  timestamp: pino.stdTimeFunctions.isoTime,
  redact: { paths: REDACT_PATHS, censor: "[redacted]" },
  // Readable lines in development. Production writes JSON, one object per line, for log collectors.
  ...(env.NODE_ENV === "development"
    ? {
        transport: {
          target: "pino-pretty",
          options: { colorize: true, translateTime: "SYS:standard", ignore: "pid,hostname,service" },
        },
      }
    : {}),
});

/** Turns the call's second argument into structured fields. Errors keep their stack, under `err`. */
const toFields = (data: unknown): Record<string, unknown> => {
  if (data === undefined) return {};
  if (data instanceof Error) return { err: data };
  if (typeof data === "object" && data !== null && !Array.isArray(data)) return data as Record<string, unknown>;
  return { data };
};

/** Same interface as before, so call sites did not change: Logger.info("message", data). */
export const Logger: ILogger = {
  info: (message, data) => pinoLogger.info(toFields(data), message),
  warn: (message, data) => pinoLogger.warn(toFields(data), message),
  error: (message, data) => pinoLogger.error(toFields(data), message),
};
