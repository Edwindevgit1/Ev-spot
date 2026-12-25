export const LOG_LEVELS = ["fatal", "error", "warn", "info", "debug", "trace", "silent"] as const;
export type LogLevel = (typeof LOG_LEVELS)[number];

export type AppConfig = {
  environment: "development" | "test" | "production";
  name: string;
  port: number;
  logLevel: LogLevel;
  /** How many reverse proxies are in front, for the client address in rate limits. */
  trustProxyHops: number;
  /** How long an unused connection is kept, in milliseconds. Unset: Node's own default. */
  keepAliveTimeout?: number;
};
