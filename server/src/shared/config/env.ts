import "dotenv/config";
import { z } from "zod";
import { parseTrustProxy } from "./trustProxy.js";

/** The same public value as in the other services' env, so they work together in development without any setup. */
const DEV_INTERNAL_SERVICE_KEY = "evspot-development-internal-service-key-not-for-production";

const schema = z
  .object({
    NODE_ENV: z.enum(["development", "test", "production"]).default("development"),
    PORT: z.coerce.number().int().default(4001),
    MONGODB_URI: z.string().min(1).default("mongodb://127.0.0.1:27017/evspot"),
    /** Verifies the access tokens the auth service signs, so both need the same value. At least 32 characters. Never commit the real value. */
    JWT_ACCESS_SECRET: z.string().min(32, "JWT_ACCESS_SECRET must be at least 32 characters"),
    /** pino log level: fatal, error, warn, info, debug, trace, silent. */
    LOG_LEVEL: z.enum(["fatal", "error", "warn", "info", "debug", "trace", "silent"]).default("info"),
    BCRYPT_SALT_ROUNDS: z.coerce.number().int().min(4).max(15).default(12),
    /** Exact origin(s) of the web apps, comma separated. Used for CORS with cookies. */
    CLIENT_URL: z.string().default("http://localhost:5173"),
    /** OSRM routing server used by the map module. The public demo is for light use only; host your own in production. */
    OSRM_URL: z.string().url().default("https://router.project-osrm.org"),
    /** OSRM server with the foot (walking) profile. Leave unset to use OSRM_URL, which must then serve foot too. The public demo serves driving only. */
    OSRM_WALKING_URL: z.string().url().optional(),
    /**
     * The reverse proxies in front of this server: a hop count, or a comma-separated list of proxy addresses / CIDR
     * ranges / loopback, linklocal, uniquelocal. Unset: 1 hop in production, none otherwise. See trustProxy.ts.
     */
    TRUST_PROXY: z.string().optional(),
    /**
     * Shared with the agent service (agent-service/). Identifies its calls, so they are rate-limited per verified driver
     * instead of sharing the agent's single address. Grants no permission. At least 32 characters. Outside production a
     * development default is used.
     */
    AGENT_SERVICE_KEY: z.string().min(32, "AGENT_SERVICE_KEY must be at least 32 characters").optional(),
    /** The notification service (notification-service/), which stores and shows notifications. Required in production. */
    NOTIFICATION_SERVICE_URL: z.preprocess((v) => (v === "" ? undefined : v), z.url().optional()),
    /** The wallet service (wallet-service/), which holds every balance. Required in production. */
    WALLET_SERVICE_URL: z.preprocess((v) => (v === "" ? undefined : v), z.url().optional()),
    /** The payment service (payment-service/): plan revenue and commission figures. Required in production. */
    PAYMENT_SERVICE_URL: z.preprocess((v) => (v === "" ? undefined : v), z.url().optional()),
    /** The subscription service (subscription-service/): which owners have a live plan. Required in production. */
    SUBSCRIPTION_SERVICE_URL: z.preprocess((v) => (v === "" ? undefined : v), z.url().optional()),
    /** How often notices that did not reach the notification service are sent again. 0 turns it off. */
    NOTIFICATION_RELAY_INTERVAL_MS: z.coerce.number().int().min(0).default(5_000),
    /** Proves that a call between EV Spot services comes from one of them. The same value on every service. At least 32 characters. */
    INTERNAL_SERVICE_KEY: z.preprocess((v) => (v === "" ? undefined : v), z.string().min(32, "INTERNAL_SERVICE_KEY must be at least 32 characters").optional()),
  })
  .refine((e) => e.NODE_ENV !== "production" || (!!e.NOTIFICATION_SERVICE_URL && !!e.INTERNAL_SERVICE_KEY && e.INTERNAL_SERVICE_KEY !== DEV_INTERNAL_SERVICE_KEY), {
    message: "NOTIFICATION_SERVICE_URL and an INTERNAL_SERVICE_KEY of your own are required in production",
    path: ["INTERNAL_SERVICE_KEY"],
  })
  .refine((e) => e.NODE_ENV !== "production" || !!e.WALLET_SERVICE_URL, {
    message: "WALLET_SERVICE_URL is required in production",
    path: ["WALLET_SERVICE_URL"],
  })
  .refine((e) => e.NODE_ENV !== "production" || !!e.PAYMENT_SERVICE_URL, {
    message: "PAYMENT_SERVICE_URL is required in production",
    path: ["PAYMENT_SERVICE_URL"],
  })
  .refine((e) => e.NODE_ENV !== "production" || !!e.SUBSCRIPTION_SERVICE_URL, {
    message: "SUBSCRIPTION_SERVICE_URL is required in production",
    path: ["SUBSCRIPTION_SERVICE_URL"],
  })
  .refine((e) => parseTrustProxy(e.TRUST_PROXY, e.NODE_ENV === "production") !== null, {
    message: "TRUST_PROXY must be a hop count (0-5) or a comma-separated list of IP addresses, CIDR ranges, loopback, linklocal or uniquelocal",
    path: ["TRUST_PROXY"],
  });

// Fail fast: a service with a bad environment must not start.
const parsed = schema.safeParse(process.env);
if (!parsed.success) {
  console.error("Invalid environment:", parsed.error.flatten().fieldErrors);
  process.exit(1);
}

/** The agent service's development key. Production must set AGENT_SERVICE_KEY (on both services) or agent calls are refused. */
const DEV_AGENT_SERVICE_KEY = "evspot-development-agent-service-key-not-for-production";

export const env = {
  ...parsed.data,
  trustProxy: parseTrustProxy(parsed.data.TRUST_PROXY, parsed.data.NODE_ENV === "production")!,
  agentServiceKey: parsed.data.AGENT_SERVICE_KEY ?? (parsed.data.NODE_ENV === "production" ? undefined : DEV_AGENT_SERVICE_KEY),
  NOTIFICATION_SERVICE_URL: (parsed.data.NOTIFICATION_SERVICE_URL ?? "http://localhost:4005").replace(/\/$/, ""),
  WALLET_SERVICE_URL: (parsed.data.WALLET_SERVICE_URL ?? "http://localhost:4009").replace(/\/$/, ""),
  PAYMENT_SERVICE_URL: (parsed.data.PAYMENT_SERVICE_URL ?? "http://localhost:4010").replace(/\/$/, ""),
  SUBSCRIPTION_SERVICE_URL: (parsed.data.SUBSCRIPTION_SERVICE_URL ?? "http://localhost:4011").replace(/\/$/, ""),
  internalServiceKey: parsed.data.INTERNAL_SERVICE_KEY ?? DEV_INTERNAL_SERVICE_KEY,
  isProd: parsed.data.NODE_ENV === "production",
  isTest: parsed.data.NODE_ENV === "test",
  clientOrigins: parsed.data.CLIENT_URL.split(",")
    .map((s) => s.trim())
    .filter(Boolean),
};
