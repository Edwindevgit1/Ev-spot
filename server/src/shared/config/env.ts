import "dotenv/config";
import { z } from "zod";
import { parseTrustProxy } from "./trustProxy.js";

const schema = z
  .object({
    NODE_ENV: z.enum(["development", "test", "production"]).default("development"),
    PORT: z.coerce.number().int().default(4001),
    /** How often the server looks for orphan bookings (a live booking whose fee was already given back). 0 turns it off. */
    ORPHAN_SWEEP_INTERVAL_MS: z.coerce.number().int().min(0).default(60_000),
    MONGODB_URI: z.string().min(1).default("mongodb://127.0.0.1:27017/evspot"),
    /** Signs access tokens. At least 32 characters. Never commit the real value. */
    JWT_ACCESS_SECRET: z.string().min(32, "JWT_ACCESS_SECRET must be at least 32 characters"),
    ACCESS_TTL_MIN: z.coerce.number().int().positive().default(15),
    REFRESH_TTL_DAYS: z.coerce.number().int().positive().default(7),
    /** pino log level: fatal, error, warn, info, debug, trace, silent. */
    LOG_LEVEL: z.enum(["fatal", "error", "warn", "info", "debug", "trace", "silent"]).default("info"),
    BCRYPT_SALT_ROUNDS: z.coerce.number().int().min(4).max(15).default(12),
    /** Exact origin(s) of the web apps, comma separated. Used for CORS with cookies. */
    CLIENT_URL: z.string().default("http://localhost:5173"),
    /** SMTP server that sends verification codes. Required in production. Without it, development prints the mail to the console. */
    SMTP_HOST: z.string().optional(),
    SMTP_PORT: z.coerce.number().int().positive().default(587),
    SMTP_USER: z.string().optional(),
    SMTP_PASS: z.string().optional(),
    SMTP_FROM: z.string().default("EV Spot <no-reply@evspot.local>"),
    /** OSRM routing server used by the map module. The public demo is for light use only; host your own in production. */
    OSRM_URL: z.string().url().default("https://router.project-osrm.org"),
    /** OSRM server with the foot (walking) profile. Leave unset to use OSRM_URL, which must then serve foot too. The public demo serves driving only. */
    OSRM_WALKING_URL: z.string().url().optional(),
    /** OAuth client ID from Google Cloud Console. Enables "Continue with Google". Public, not a secret. */
    GOOGLE_CLIENT_ID: z.string().optional(),
    /** Signs and verifies subscription payments and gateway webhooks. At least 16 characters. Without it, fixed-plan payments are refused in production. */
    PAYMENT_GATEWAY_SECRET: z.string().min(16, "PAYMENT_GATEWAY_SECRET must be at least 16 characters").optional(),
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
  })
  .refine((e) => e.NODE_ENV !== "production" || !!e.SMTP_HOST, {
    message: "SMTP_HOST is required in production",
    path: ["SMTP_HOST"],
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
  isProd: parsed.data.NODE_ENV === "production",
  isTest: parsed.data.NODE_ENV === "test",
  clientOrigins: parsed.data.CLIENT_URL.split(",")
    .map((s) => s.trim())
    .filter(Boolean),
};
