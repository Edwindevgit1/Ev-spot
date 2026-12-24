import { z } from "zod";

/** The same public value as in the other services' env, so they work together in development without any setup. */
const DEV_INTERNAL_SERVICE_KEY = "evspot-development-internal-service-key-not-for-production";

const DEV_AGENT_SERVICE_KEY = "evspot-development-agent-service-key-not-for-production";

const url = z.preprocess((v) => (v === "" ? undefined : v), z.url().optional());

const schema = z
  .object({
    /** Not NODE_ENV: `next start` always sets that to production. Production: rate limits on, every setting required. */
    APP_ENV: z.enum(["development", "test", "production"]),
    /** This service's own database. No other service connects to it. */
    MONGODB_URI: z.string().min(1).default("mongodb://127.0.0.1:27017/station_db"),
    /** Verifies the access tokens the auth service signs. The same value as there. At least 32 characters. */
    JWT_ACCESS_SECRET: z.string({ error: "JWT_ACCESS_SECRET is required" }).min(32, "JWT_ACCESS_SECRET must be at least 32 characters"),
    LOG_LEVEL: z.enum(["fatal", "error", "warn", "info", "debug", "trace", "silent"]).default("info"),
    /** The user service: who the signed-in account is, and the owners' contact details. Required in production. */
    USER_SERVICE_URL: url,
    /** The subscription service: which owners have a live plan, so whose stations are shown. Required in production. */
    SUBSCRIPTION_SERVICE_URL: url,
    /** The notification service, which tells owners about reviews and blocks. Required in production. */
    NOTIFICATION_SERVICE_URL: url,
    /** RabbitMQ, which keeps the notices until the notification service has stored them. Unset, they go over HTTP. Holds a password. */
    RABBITMQ_URL: z.preprocess((v) => (v === "" ? undefined : v), z.url({ protocol: /^amqps?$/, error: "RABBITMQ_URL must be an amqp:// or amqps:// address" }).optional()),
    /** OSRM routing server for driving directions. The public demo is for light use only; host your own in production. */
    OSRM_URL: z.url().default("https://router.project-osrm.org"),
    /** OSRM server with the foot (walking) profile. Unset: OSRM_URL, which must then serve foot too. The public demo serves driving only. */
    OSRM_WALKING_URL: url,
    /** Shared with the agent service, so its calls are rate-limited per driver. Grants no permission. At least 32 characters. */
    AGENT_SERVICE_KEY: z.preprocess((v) => (v === "" ? undefined : v), z.string().min(32, "AGENT_SERVICE_KEY must be at least 32 characters").optional()),
    /** Proves that a call between EV Spot services comes from one of them. At least 32 characters. */
    INTERNAL_SERVICE_KEY: z.preprocess((v) => (v === "" ? undefined : v), z.string().min(32, "INTERNAL_SERVICE_KEY must be at least 32 characters").optional()),
    /** How often notices the notification service has not taken yet are sent again. 0 turns it off. */
    SYNC_INTERVAL_MS: z.coerce.number().int().min(0).default(5_000),
    /** How many reverse proxies stand in front. The client address is the one the outermost of them added. */
    TRUST_PROXY_HOPS: z.coerce.number().int().min(1).max(5).default(1),
  })
  .superRefine((e, ctx) => {
    if (e.APP_ENV !== "production") return;
    for (const key of ["USER_SERVICE_URL", "SUBSCRIPTION_SERVICE_URL", "NOTIFICATION_SERVICE_URL", "INTERNAL_SERVICE_KEY"] as const) {
      if (!e[key]) ctx.addIssue({ code: "custom", path: [key], message: `${key} is required in production` });
    }
    if (e.INTERNAL_SERVICE_KEY === DEV_INTERNAL_SERVICE_KEY) ctx.addIssue({ code: "custom", path: ["INTERNAL_SERVICE_KEY"], message: "INTERNAL_SERVICE_KEY is the public development key" });
    if (e.AGENT_SERVICE_KEY === DEV_AGENT_SERVICE_KEY) ctx.addIssue({ code: "custom", path: ["AGENT_SERVICE_KEY"], message: "AGENT_SERVICE_KEY is the public development key" });
  });

export type Env = ReturnType<typeof parseEnv>;

/** Pure, so tests can call it. Throws with the names of the bad variables, never their values. */
export function parseEnv(source: Record<string, string | undefined>) {
  const parsed = schema.safeParse({ ...source, APP_ENV: source.APP_ENV || source.NODE_ENV || "development" });
  if (!parsed.success) throw new Error(`Invalid environment: ${parsed.error.issues.map((i) => i.message).join("; ")}`);
  const e = parsed.data;
  return {
    ...e,
    USER_SERVICE_URL: (e.USER_SERVICE_URL ?? "http://localhost:4004").replace(/\/$/, ""),
    SUBSCRIPTION_SERVICE_URL: (e.SUBSCRIPTION_SERVICE_URL ?? "http://localhost:4011").replace(/\/$/, ""),
    NOTIFICATION_SERVICE_URL: (e.NOTIFICATION_SERVICE_URL ?? "http://localhost:4005").replace(/\/$/, ""),
    OSRM_WALKING_URL: e.OSRM_WALKING_URL ?? e.OSRM_URL,
    AGENT_SERVICE_KEY: e.AGENT_SERVICE_KEY ?? (e.APP_ENV === "production" ? undefined : DEV_AGENT_SERVICE_KEY),
    INTERNAL_SERVICE_KEY: e.INTERNAL_SERVICE_KEY ?? DEV_INTERNAL_SERVICE_KEY,
    isProd: e.APP_ENV === "production",
    isTest: e.APP_ENV === "test",
  };
}

let cached: Env | undefined;
/** Read on first use, not on import: `next build` imports every route, and a build has no secrets. */
export const getEnv = (): Env => (cached ??= parseEnv(process.env));
