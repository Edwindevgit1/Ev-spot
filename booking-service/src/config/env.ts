import { z } from "zod";
import { DEFAULT_DATABASE_URL } from "./databaseUrl";

/** The same public values as in the other services' env, so they work together in development without any setup. */
const DEV_INTERNAL_SERVICE_KEY = "evspot-development-internal-service-key-not-for-production";
const DEV_AGENT_SERVICE_KEY = "evspot-development-agent-service-key-not-for-production";

const blankIsUnset = (v: unknown) => (v === "" ? undefined : v);
const url = z.preprocess(blankIsUnset, z.url().optional());
const interval = (fallback: number) => z.coerce.number().int().min(0).default(fallback);

const schema = z
  .object({
    /** Not NODE_ENV: `next start` always sets that to production. Production: rate limits on, every setting required. */
    APP_ENV: z.enum(["development", "test", "production"]),
    /** This service's own database. No other service connects to it. */
    DATABASE_URL: z.string().min(1).default(DEFAULT_DATABASE_URL),
    /** Verifies the access tokens the auth service signs. The same value as there. At least 32 characters. */
    JWT_ACCESS_SECRET: z.string({ error: "JWT_ACCESS_SECRET is required" }).min(32, "JWT_ACCESS_SECRET must be at least 32 characters"),
    LOG_LEVEL: z.enum(["fatal", "error", "warn", "info", "debug", "trace", "silent"]).default("info"),
    /** The station service: which stations can be booked. Required in production. */
    STATION_SERVICE_URL: url,
    /** The wallet service: every balance, and the money of every booking. Required in production. */
    WALLET_SERVICE_URL: url,
    /** The payment service: the platform commission. Required in production. */
    PAYMENT_SERVICE_URL: url,
    /** The subscription service: whether an owner has a live plan. Required in production. */
    SUBSCRIPTION_SERVICE_URL: url,
    /** The user service: who the signed-in account is, and customers' contact details. Required in production. */
    USER_SERVICE_URL: url,
    /** The notification service, which stores and shows notices. Required in production. */
    NOTIFICATION_SERVICE_URL: url,
    /** RabbitMQ, which keeps the notices until the notification service has stored them. Unset, they go over HTTP. Holds a password. */
    RABBITMQ_URL: z.preprocess((v) => (v === "" ? undefined : v), z.url({ protocol: /^amqps?$/, error: "RABBITMQ_URL must be an amqp:// or amqps:// address" }).optional()),
    /** Proves that a call between EV Spot services comes from one of them. At least 32 characters. */
    INTERNAL_SERVICE_KEY: z.preprocess(blankIsUnset, z.string().min(32, "INTERNAL_SERVICE_KEY must be at least 32 characters").optional()),
    /** The agent service's key: its calls are rate-limited per driver. The same value as there. */
    AGENT_SERVICE_KEY: z.preprocess(blankIsUnset, z.string().min(32, "AGENT_SERVICE_KEY must be at least 32 characters").optional()),
    /** How often unfinished bookings, payments, payouts and held fees are swept. 0 turns it off. */
    SWEEP_INTERVAL_MS: interval(60_000),
    /** How often notices that did not reach the notification service are sent again. 0 turns it off. */
    NOTIFICATION_RELAY_INTERVAL_MS: interval(5_000),
    /** How many reverse proxies stand in front. The client address is the one the outermost of them added. */
    TRUST_PROXY_HOPS: z.coerce.number().int().min(1).max(5).default(1),
    /** "none": there was never an older database to import, so held booking fees may be swept from the start. */
    LEGACY_DATA: z.preprocess(blankIsUnset, z.enum(["none"], { error: 'LEGACY_DATA can only be "none"' }).optional()),
  })
  .superRefine((e, ctx) => {
    if (e.APP_ENV !== "production") return;
    for (const key of [
      "STATION_SERVICE_URL",
      "WALLET_SERVICE_URL",
      "PAYMENT_SERVICE_URL",
      "SUBSCRIPTION_SERVICE_URL",
      "USER_SERVICE_URL",
      "NOTIFICATION_SERVICE_URL",
      "INTERNAL_SERVICE_KEY",
    ] as const) {
      if (!e[key]) ctx.addIssue({ code: "custom", path: [key], message: `${key} is required in production` });
    }
    if (e.INTERNAL_SERVICE_KEY === DEV_INTERNAL_SERVICE_KEY) ctx.addIssue({ code: "custom", path: ["INTERNAL_SERVICE_KEY"], message: "INTERNAL_SERVICE_KEY is the public development key" });
    if (e.AGENT_SERVICE_KEY === DEV_AGENT_SERVICE_KEY) ctx.addIssue({ code: "custom", path: ["AGENT_SERVICE_KEY"], message: "AGENT_SERVICE_KEY is the public development key" });
  });

export type Env = ReturnType<typeof parseEnv>;

const trimmed = (value: string) => value.replace(/\/$/, "");

/** Pure, so tests can call it. Throws with the names of the bad variables, never their values. */
export function parseEnv(source: Record<string, string | undefined>) {
  const parsed = schema.safeParse({ ...source, APP_ENV: source.APP_ENV || source.NODE_ENV || "development" });
  if (!parsed.success) throw new Error(`Invalid environment: ${parsed.error.issues.map((i) => i.message).join("; ")}`);
  const e = parsed.data;
  const isProd = e.APP_ENV === "production";
  return {
    ...e,
    STATION_SERVICE_URL: trimmed(e.STATION_SERVICE_URL ?? "http://localhost:4006"),
    WALLET_SERVICE_URL: trimmed(e.WALLET_SERVICE_URL ?? "http://localhost:4009"),
    PAYMENT_SERVICE_URL: trimmed(e.PAYMENT_SERVICE_URL ?? "http://localhost:4010"),
    SUBSCRIPTION_SERVICE_URL: trimmed(e.SUBSCRIPTION_SERVICE_URL ?? "http://localhost:4011"),
    USER_SERVICE_URL: trimmed(e.USER_SERVICE_URL ?? "http://localhost:4004"),
    NOTIFICATION_SERVICE_URL: trimmed(e.NOTIFICATION_SERVICE_URL ?? "http://localhost:4005"),
    INTERNAL_SERVICE_KEY: e.INTERNAL_SERVICE_KEY ?? DEV_INTERNAL_SERVICE_KEY,
    /** In production there is no built-in key: without one of its own the agent's calls are refused. */
    AGENT_SERVICE_KEY: e.AGENT_SERVICE_KEY ?? (isProd ? undefined : DEV_AGENT_SERVICE_KEY),
    isProd,
    isTest: e.APP_ENV === "test",
  };
}

let cached: Env | undefined;
/** Read on first use, not on import: `next build` imports every route, and a build has no secrets. */
export const getEnv = (): Env => (cached ??= parseEnv(process.env));
