import pino, { type Logger as PinoLogger } from "pino";
import { getEnv } from "@/config/env";
import { traceFields } from "./traceContext";

export interface ILogger {
  info(message: string, data?: unknown): void;
  warn(message: string, data?: unknown): void;
  error(message: string, data?: unknown): void;
}

/** Fields that must never reach a log line, even by accident. */
const SECRET = ["password", "token", "accessToken", "refreshToken", "key", "keyHash"];
const REDACT_PATHS = [...SECRET, ...SECRET.map((k) => `*.${k}`), "req.headers.authorization", "req.headers.cookie", 'req.headers["x-evspot-charger-key"]'];

let instance: PinoLogger | undefined;
const logger = (): PinoLogger => {
  const env = getEnv();
  return (instance ??= pino({
    level: env.LOG_LEVEL,
    base: { service: "ev-spot-charging-service" },
    timestamp: pino.stdTimeFunctions.isoTime,
    mixin: () => traceFields(),
    redact: { paths: REDACT_PATHS, censor: "[redacted]" },
    // Readable lines in development. Everywhere else JSON, one object per line, for log collectors.
    ...(env.APP_ENV === "development" ? { transport: { target: "pino-pretty", options: { colorize: true, translateTime: "SYS:standard", ignore: "pid,hostname,service" } } } : {}),
  }));
};

/** Turns the call's second argument into structured fields. Errors keep their stack, under `err`. */
const toFields = (data: unknown): Record<string, unknown> => {
  if (data === undefined) return {};
  if (data instanceof Error) return { err: data };
  if (typeof data === "object" && data !== null && !Array.isArray(data)) return data as Record<string, unknown>;
  return { data };
};

export const Logger: ILogger = {
  info: (message, data) => logger().info(toFields(data), message),
  warn: (message, data) => logger().warn(toFields(data), message),
  error: (message, data) => logger().error(toFields(data), message),
};
