import { z } from "zod";
import { DEV_SERVICE_URLS, SERVICE_NAMES, type ServiceName, serviceUrlVariable } from "../constants/services.ts";

const blankIsUnset = (v: unknown) => (v === "" ? undefined : v);
const wholeNumber = (fallback: number, min: number, max: number) => z.preprocess(blankIsUnset, z.coerce.number().int().min(min).max(max).default(fallback));

/** An address of its own: no path, query or sign-in details, so nothing can be added in front of a service's paths. */
const serviceUrl = z
  .url({ protocol: /^https?$/ })
  .refine((v) => {
    // zod has already said so when it is no address at all, but asks this too.
    if (!URL.canParse(v)) return true;
    const u = new URL(v);
    return u.pathname === "/" && !u.search && !u.hash && !u.username && !u.password;
  }, "must be only a scheme, host and port")
  .transform((v) => (URL.canParse(v) ? new URL(v).origin : v));

/** Its address can hold a password: like every value here, it is never repeated in an error. */
const redisUrl = z.preprocess(blankIsUnset, z.url({ protocol: /^rediss?$/, error: "is not a Redis address (redis:// or rediss://)" }).optional());

const origins = z
  .string()
  .default("")
  .transform((v) =>
    v
      .split(",")
      .map((s) => s.trim())
      .filter(Boolean),
  )
  // "*" is refused here too: answers carry a person's session, so each origin is named.
  .refine((list) => list.every((o) => URL.canParse(o) && new URL(o).origin === o), "must be origins such as https://app.example.com, comma separated");

const schema = z.object({
  APP_ENV: z.enum(["development", "test", "production"]),
  PORT: wholeNumber(4000, 0, 65535),
  JWT_ACCESS_SECRET: z.string({ error: "is required" }).min(32, "must be at least 32 characters"),
  CORS_ORIGINS: origins,
  TRUST_PROXY_HOPS: wholeNumber(1, 0, 5),
  RATE_LIMIT_PER_MINUTE: wholeNumber(600, 1, 1_000_000),
  RATE_LIMIT_SIGN_IN_PER_MINUTE: wholeNumber(60, 1, 1_000_000),
  RATE_LIMIT_CHARGER_PER_MINUTE: wholeNumber(1200, 1, 1_000_000),
  REDIS_URL: redisUrl,
  MAX_BODY_BYTES: wholeNumber(10 * 1024 * 1024, 1, 1024 ** 3),
  UPSTREAM_TIMEOUT_MS: wholeNumber(30_000, 1, 600_000),
  AGENT_TIMEOUT_MS: wholeNumber(130_000, 1, 600_000),
  STREAM_IDLE_TIMEOUT_MS: wholeNumber(75_000, 1, 3_600_000),
  SHUTDOWN_TIMEOUT_MS: wholeNumber(25_000, 0, 300_000),
  LOG_LEVEL: z.preprocess(blankIsUnset, z.enum(["fatal", "error", "warn", "info", "debug", "trace", "silent"]).default("info")),
});

export type Env = ReturnType<typeof parseEnv>;

/** Pure, so tests can call it. Throws with the names of every bad variable at once, never their values. */
export function parseEnv(source: Record<string, string | undefined>) {
  const APP_ENV = source.APP_ENV || source.NODE_ENV || "development";
  const production = APP_ENV === "production";
  const parsed = schema.safeParse({ ...source, APP_ENV, CORS_ORIGINS: source.CORS_ORIGINS ?? (production ? "" : "http://localhost:5173") });
  const problems = parsed.success ? [] : parsed.error.issues.map((i) => `${i.path.join(".")} ${i.message}`);

  const services = {} as Record<ServiceName, string>;
  for (const name of SERVICE_NAMES) {
    const variable = serviceUrlVariable(name);
    const value = source[variable] || (production ? undefined : DEV_SERVICE_URLS[name]);
    const url = serviceUrl.safeParse(value);
    if (url.success) services[name] = url.data;
    else problems.push(value === undefined ? `${variable} is required in production` : `${variable} is not a service address (a scheme, host and port)`);
  }
  if (!parsed.success || problems.length > 0) throw new Error(`Invalid environment: ${problems.join("; ")}`);
  return { ...parsed.data, services, isTest: APP_ENV === "test" };
}
