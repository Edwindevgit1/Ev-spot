import { z } from "zod";

/** The same public value as in the other services' env, so they work together in development without any setup. */
const DEV_INTERNAL_SERVICE_KEY = "evspot-development-internal-service-key-not-for-production";

/**
 * Signs payments while payments are simulated and no secret is set. It is public (it is here), so it must never verify
 * anything where simulation is off.
 */
export const DEV_PAYMENT_SECRET = "evspot-development-payment-secret";

const url = z.preprocess((v) => (v === "" ? undefined : v), z.url().optional());

const schema = z
  .object({
    /** Not NODE_ENV: `next start` always sets that to production. Production: rate limits on, every setting required. */
    APP_ENV: z.enum(["development", "test", "production"]),
    /** This service's own database. No other service connects to it. */
    MONGODB_URI: z.string().min(1).default("mongodb://127.0.0.1:27017/payment_db"),
    /** Verifies the access tokens the auth service signs. The same value as there. At least 32 characters. */
    JWT_ACCESS_SECRET: z.string({ error: "JWT_ACCESS_SECRET is required" }).min(32, "JWT_ACCESS_SECRET must be at least 32 characters"),
    LOG_LEVEL: z.enum(["fatal", "error", "warn", "info", "debug", "trace", "silent"]).default("info"),
    /** The user service: who the signed-in account is. Required in production. */
    USER_SERVICE_URL: url,
    /** The wallet service: plans are paid from the owner's wallet. Required in production. */
    WALLET_SERVICE_URL: url,
    /** The subscription service: the plans that are paid for. Required in production. */
    SUBSCRIPTION_SERVICE_URL: url,
    /** The notification service, which stores and shows notices. Required in production. */
    NOTIFICATION_SERVICE_URL: url,
    /** RabbitMQ, which keeps the notices until the notification service has stored them. Unset, they go over HTTP. Holds a password. */
    RABBITMQ_URL: z.preprocess((v) => (v === "" ? undefined : v), z.url({ protocol: /^amqps?$/, error: "RABBITMQ_URL must be an amqp:// or amqps:// address" }).optional()),
    /** The station and booking services: what the admin dashboard shows of stations and bookings. Required in production. */
    STATION_SERVICE_URL: url,
    BOOKING_SERVICE_URL: url,
    /** "none": there was never an older database to import. Otherwise no plan money is served until the import has run. */
    LEGACY_DATA: z.preprocess((v) => (v === "" ? undefined : v), z.enum(["none"], { error: 'LEGACY_DATA can only be "none"' }).optional()),
    /** Proves that a call between EV Spot services comes from one of them. At least 32 characters. */
    INTERNAL_SERVICE_KEY: z.preprocess((v) => (v === "" ? undefined : v), z.string().min(32, "INTERNAL_SERVICE_KEY must be at least 32 characters").optional()),
    /**
     * "true" turns on test plan payments and the development payment secret. Off unless set, and refused in production.
     * Payments made with it on are stored as simulated. The same value as on the wallet service.
     */
    PAYMENTS_SIMULATED: z.enum(["true", "false"]).default("false"),
    /** Signs and verifies gateway payments and webhooks. At least 16 characters. Without it, gateway payments are refused unless payments are simulated. */
    PAYMENT_GATEWAY_SECRET: z.preprocess((v) => (v === "" ? undefined : v), z.string().min(16, "PAYMENT_GATEWAY_SECRET must be at least 16 characters").optional()),
    /**
     * Razorpay, for adding money to a wallet. Both or neither: without them nobody can add money (except test money, see
     * PAYMENTS_SIMULATED). Test keys (rzp_test_) are refused in production, whose wallets pay for real charging, and live keys
     * (rzp_live_) everywhere else, so that a development machine never takes real money.
     */
    RAZORPAY_KEY_ID: z.preprocess(
      (v) => (v === "" ? undefined : v),
      z
        .string()
        .regex(/^rzp_(test|live)_\w+$/, "RAZORPAY_KEY_ID must start with rzp_test_ or rzp_live_")
        .optional(),
    ),
    RAZORPAY_KEY_SECRET: z.preprocess((v) => (v === "" ? undefined : v), z.string().min(8, "RAZORPAY_KEY_SECRET is too short").optional()),
    /** Verifies Razorpay's reports to /webhooks/topups. Unset, they are refused, and Razorpay is asked every few minutes instead. */
    RAZORPAY_WEBHOOK_SECRET: z.preprocess((v) => (v === "" ? undefined : v), z.string().min(16, "RAZORPAY_WEBHOOK_SECRET must be at least 16 characters").optional()),
    /** A stand-in for Razorpay in tests. The key secret is sent there, so anything but a test refuses it. */
    RAZORPAY_API_URL: url,
    /** How often plan payments that stopped half way are finished. 0 turns it off. */
    SWEEP_INTERVAL_MS: z.coerce.number().int().min(0).default(60_000),
    /** How often notices that did not reach the notification service are sent again. 0 turns it off. */
    NOTIFICATION_RELAY_INTERVAL_MS: z.coerce.number().int().min(0).default(5_000),
    /** How many reverse proxies stand in front. The client address is the one the outermost of them added. */
    TRUST_PROXY_HOPS: z.coerce.number().int().min(1).max(5).default(1),
  })
  .superRefine((e, ctx) => {
    if (e.PAYMENTS_SIMULATED !== "true" && e.PAYMENT_GATEWAY_SECRET === DEV_PAYMENT_SECRET)
      ctx.addIssue({ code: "custom", path: ["PAYMENT_GATEWAY_SECRET"], message: "PAYMENT_GATEWAY_SECRET is the public development secret, which is only allowed while payments are simulated" });
    if (!e.RAZORPAY_KEY_ID !== !e.RAZORPAY_KEY_SECRET) ctx.addIssue({ code: "custom", path: ["RAZORPAY_KEY_SECRET"], message: "RAZORPAY_KEY_ID and RAZORPAY_KEY_SECRET must be set together" });
    if (e.RAZORPAY_API_URL && e.APP_ENV !== "test") ctx.addIssue({ code: "custom", path: ["RAZORPAY_API_URL"], message: "RAZORPAY_API_URL is only for tests" });
    if (e.APP_ENV !== "production" && e.RAZORPAY_KEY_ID?.startsWith("rzp_live_"))
      ctx.addIssue({ code: "custom", path: ["RAZORPAY_KEY_ID"], message: "RAZORPAY_KEY_ID is a live key, which takes real money: use a test key (rzp_test_) outside production" });
    if (e.APP_ENV !== "production") return;
    if (e.RAZORPAY_KEY_ID?.startsWith("rzp_test_")) ctx.addIssue({ code: "custom", path: ["RAZORPAY_KEY_ID"], message: "RAZORPAY_KEY_ID is a test key, which cannot be used in production" });
    if (e.PAYMENTS_SIMULATED === "true") ctx.addIssue({ code: "custom", path: ["PAYMENTS_SIMULATED"], message: "PAYMENTS_SIMULATED cannot be true in production" });
    for (const key of [
      "USER_SERVICE_URL",
      "SUBSCRIPTION_SERVICE_URL",
      "WALLET_SERVICE_URL",
      "NOTIFICATION_SERVICE_URL",
      "STATION_SERVICE_URL",
      "BOOKING_SERVICE_URL",
      "INTERNAL_SERVICE_KEY",
    ] as const) {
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
    USER_SERVICE_URL: (e.USER_SERVICE_URL ?? "http://localhost:4004").replace(/\/$/, ""),
    WALLET_SERVICE_URL: (e.WALLET_SERVICE_URL ?? "http://localhost:4009").replace(/\/$/, ""),
    SUBSCRIPTION_SERVICE_URL: (e.SUBSCRIPTION_SERVICE_URL ?? "http://localhost:4011").replace(/\/$/, ""),
    NOTIFICATION_SERVICE_URL: (e.NOTIFICATION_SERVICE_URL ?? "http://localhost:4005").replace(/\/$/, ""),
    STATION_SERVICE_URL: (e.STATION_SERVICE_URL ?? "http://localhost:4006").replace(/\/$/, ""),
    BOOKING_SERVICE_URL: (e.BOOKING_SERVICE_URL ?? "http://localhost:4007").replace(/\/$/, ""),
    INTERNAL_SERVICE_KEY: e.INTERNAL_SERVICE_KEY ?? DEV_INTERNAL_SERVICE_KEY,
    isProd: e.APP_ENV === "production",
    isTest: e.APP_ENV === "test",
    paymentsSimulated: e.PAYMENTS_SIMULATED === "true",
    razorpay: e.RAZORPAY_KEY_ID && e.RAZORPAY_KEY_SECRET ? { keyId: e.RAZORPAY_KEY_ID, keySecret: e.RAZORPAY_KEY_SECRET, webhookSecret: e.RAZORPAY_WEBHOOK_SECRET } : undefined,
    RAZORPAY_API_URL: (e.RAZORPAY_API_URL ?? "https://api.razorpay.com").replace(/\/$/, ""),
    paymentSecret: e.PAYMENT_GATEWAY_SECRET ?? (e.PAYMENTS_SIMULATED === "true" ? DEV_PAYMENT_SECRET : undefined),
  };
}

let cached: Env | undefined;
/** Read on first use, not on import: `next build` imports every route, and a build has no secrets. */
export const getEnv = (): Env => (cached ??= parseEnv(process.env));
