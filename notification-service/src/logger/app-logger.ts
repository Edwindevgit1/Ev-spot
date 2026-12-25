import type { LoggerService } from "@nestjs/common";
import pino, { type Logger as PinoLogger } from "pino";
import type { AppConfig } from "../config/app-config.type";
import { traceFields } from "../utils/trace-context";
import { REDACTED_FIELDS } from "./redacted-fields";

const REDACT_PATHS = [
  ...REDACTED_FIELDS,
  ...REDACTED_FIELDS.map((k) => `*.${k}`),
  "req.headers.authorization",
  "req.headers.cookie",
  'req.headers["x-evspot-service-key"]',
  'req.headers["x-evspot-charger-key"]',
];

/** What Nest says about itself while it starts: only worth reading when something is wrong with that. */
const FRAMEWORK = new Set(["InstanceLoader", "NestApplication", "NestApplicationContext", "NestFactory", "RouterExplorer", "RoutesResolver"]);

type Level = "fatal" | "error" | "warn" | "info" | "debug" | "trace";

/**
 * Where Nest's Logger writes: one JSON object per line, for log collectors, and readable lines in development.
 *   this.logger.warn("The user service did not answer", { reason });
 * The second argument becomes fields of the line. An error keeps its stack, under `err`.
 */
export class AppLogger implements LoggerService {
  private readonly pino: PinoLogger;

  constructor({ environment, logLevel, name }: AppConfig) {
    this.pino = pino({
      level: logLevel,
      base: { service: name },
      timestamp: pino.stdTimeFunctions.isoTime,
      mixin: () => traceFields(),
      redact: { paths: REDACT_PATHS, censor: "[redacted]" },
      ...(environment === "development" ? { transport: { target: "pino-pretty", options: { colorize: true, translateTime: "SYS:standard", ignore: "pid,hostname,service" } } } : {}),
    });
  }

  log(message: unknown, ...params: unknown[]): void {
    this.write("info", message, params);
  }
  warn(message: unknown, ...params: unknown[]): void {
    this.write("warn", message, params);
  }
  error(message: unknown, ...params: unknown[]): void {
    this.write("error", message, params);
  }
  fatal(message: unknown, ...params: unknown[]): void {
    this.write("fatal", message, params);
  }
  debug(message: unknown, ...params: unknown[]): void {
    this.write("debug", message, params);
  }
  verbose(message: unknown, ...params: unknown[]): void {
    this.write("trace", message, params);
  }

  private write(level: Level, message: unknown, params: unknown[]): void {
    // Nest's Logger puts the name of the class that logs last.
    const context = typeof params.at(-1) === "string" ? (params.at(-1) as string) : undefined;
    const data = context === undefined ? params : params.slice(0, -1);
    const fields = Object.assign({}, ...data.map(toFields)) as Record<string, unknown>;
    const at = level === "info" && context && FRAMEWORK.has(context) ? "debug" : level;
    this.pino[at]({ ...(context ? { context } : {}), ...fields, ...(message instanceof Error ? { err: message } : {}) }, message instanceof Error ? message.message : String(message));
  }
}

const toFields = (data: unknown): Record<string, unknown> => {
  if (data === undefined) return {};
  if (data instanceof Error) return { err: data };
  // Nest's own errors come with their stack as text.
  if (typeof data === "string") return { stack: data };
  if (typeof data === "object" && data !== null && !Array.isArray(data)) return data as Record<string, unknown>;
  return { data };
};
