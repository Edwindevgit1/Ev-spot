import { z } from "zod";

/**
 * Development values, the same as in server/src/shared/config/env.ts, so the two work together without any setup.
 * Public (they are here), so production refuses to start without its own.
 */
const DEV_INTERNAL_SERVICE_KEY = "evspot-development-internal-service-key-not-for-production";

/** An empty value in .env means "not set". */
const optional = z.preprocess((v) => (v === "" ? undefined : v), z.string().optional());

const schema = z
  .object({
    /**
     * Which environment this is. Not NODE_ENV: `next start` always sets that to production, also for the end-to-end tests.
     * Production: cookies are Secure, rate limits are on, and every secret must be given.
     */
    APP_ENV: z.enum(["development", "test", "production"]),
    /** Shared with the server (server/) until the User service exists: this service owns the auth_* collections in it. */
    MONGODB_URI: z.string().min(1).default("mongodb://127.0.0.1:27017/evspot"),
    /** Signs access tokens. The server verifies them, so both need the same value. At least 32 characters. */
    JWT_ACCESS_SECRET: z.string({ error: "JWT_ACCESS_SECRET is required" }).min(32, "JWT_ACCESS_SECRET must be at least 32 characters"),
    ACCESS_TTL_MIN: z.coerce.number().int().positive().default(15),
    REFRESH_TTL_DAYS: z.coerce.number().int().positive().default(7),
    BCRYPT_SALT_ROUNDS: z.coerce.number().int().min(4).max(15).default(12),
    /** pino log level. */
    LOG_LEVEL: z.enum(["fatal", "error", "warn", "info", "debug", "trace", "silent"]).default("info"),
    /** Sends the emailed codes. Required in production. Without it, development prints the mail to the terminal. */
    SMTP_HOST: optional,
    SMTP_PORT: z.coerce.number().int().positive().default(587),
    SMTP_USER: optional,
    SMTP_PASS: optional,
    SMTP_FROM: z.string().default("EV Spot <no-reply@evspot.local>"),
    /** OAuth client ID from Google Cloud Console. Enables "Continue with Google". Public, not a secret. */
    GOOGLE_CLIENT_ID: optional,
    /** The EV Spot server, told about new accounts so it can welcome them. Required in production. */
    SERVER_URL: z.preprocess((v) => (v === "" ? undefined : v), z.url().optional()),
    /** Proves that a call between the server and this service comes from the other one. At least 32 characters. */
    INTERNAL_SERVICE_KEY: z.preprocess((v) => (v === "" ? undefined : v), z.string().min(32, "INTERNAL_SERVICE_KEY must be at least 32 characters").optional()),
    /** How many reverse proxies stand in front. The client address is the one the outermost of them added. */
    TRUST_PROXY_HOPS: z.coerce.number().int().min(1).max(5).default(1),
  })
  .superRefine((e, ctx) => {
    if (e.APP_ENV !== "production") return;
    for (const key of ["SMTP_HOST", "SERVER_URL", "INTERNAL_SERVICE_KEY"] as const) {
      if (!e[key]) ctx.addIssue({ code: "custom", path: [key], message: `${key} is required in production` });
    }
    if (e.INTERNAL_SERVICE_KEY === DEV_INTERNAL_SERVICE_KEY) ctx.addIssue({ code: "custom", path: ["INTERNAL_SERVICE_KEY"], message: "INTERNAL_SERVICE_KEY is the public development key" });
  });

export type Env = ReturnType<typeof parseEnv>;

/** Pure, so tests can call it. Throws with the names of the bad variables, never their values. */
export function parseEnv(source: Record<string, string | undefined>) {
  const parsed = schema.safeParse({ ...source, APP_ENV: source.APP_ENV || source.NODE_ENV || "development" });
  if (!parsed.success) throw new Error(`Invalid environment: ${parsed.error.issues.map((i) => i.message).join("; ")}`);
  const e = parsed.data;
  return {
    ...e,
    SERVER_URL: (e.SERVER_URL ?? "http://localhost:4001").replace(/\/$/, ""),
    INTERNAL_SERVICE_KEY: e.INTERNAL_SERVICE_KEY ?? DEV_INTERNAL_SERVICE_KEY,
    isProd: e.APP_ENV === "production",
    isTest: e.APP_ENV === "test",
  };
}

let cached: Env | undefined;
/** Read on first use, not on import: `next build` imports every route, and a build has no secrets. */
export const getEnv = (): Env => (cached ??= parseEnv(process.env));
