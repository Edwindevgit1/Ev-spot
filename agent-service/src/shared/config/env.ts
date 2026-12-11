import "dotenv/config";
import { z } from "zod";
import { parseTrustProxy } from "./trustProxy.js";

/** Development defaults. Production must set each of these itself: inside a container, localhost is the container. */
const DEV_DEFAULTS = {
  MONGODB_URI: "mongodb://127.0.0.1:27017/evspot_agent",
  EVSPOT_API_URL: "http://localhost:4001",
  OLLAMA_URL: "http://localhost:11434",
} as const;

/** Matches the EV Spot server's development default. Production sets AGENT_SERVICE_KEY on both services. */
const DEV_AGENT_SERVICE_KEY = "evspot-development-agent-service-key-not-for-production";

const schema = z
  .object({
    NODE_ENV: z.enum(["development", "test", "production"]).default("development"),
    PORT: z.coerce.number().int().min(1).max(65535).default(4002),
    /** The agent's own database. Must be `evspot_agent` (or `evspot_agent_<suffix>`); see db.ts. Never the EV Spot server's `evspot`. */
    MONGODB_URI: z.string().min(1).optional(),
    /** Base URL of the EV Spot server (the monolith). Server-to-server; the browser never sees it. */
    EVSPOT_API_URL: z.url().optional(),
    /** Base URL of the Ollama HTTP API. */
    OLLAMA_URL: z.url().optional(),
    OLLAMA_MODEL: z.string().min(1).default("llama3.2:latest"),
    /** Context window per call, in tokens. Ollama's own default is much smaller than the model's, and overflow is cut silently. */
    OLLAMA_NUM_CTX: z.coerce.number().int().min(2048).max(131_072).default(8192),
    /** How long Ollama keeps the model loaded between calls: "10m", "1h", "0" (unload) or "-1" (keep). */
    OLLAMA_KEEP_ALIVE: z
      .string()
      .regex(/^(-1|0|\d+[smh])$/, "OLLAMA_KEEP_ALIVE must look like 10m, 1h, 0 or -1")
      .default("10m"),
    /** Most tokens in one model reply. */
    LLM_MAX_REPLY_TOKENS: z.coerce.number().int().min(32).max(4096).default(300),
    /** Low: the agent wants consistent tool choices, not creative ones. */
    LLM_TEMPERATURE: z.coerce.number().min(0).max(1).default(0.1),
    /** Model calls in one driver turn (each may ask for tools). */
    AGENT_MAX_ITERATIONS: z.coerce.number().int().min(1).max(6).default(3),
    /** Tool calls run in one driver turn, in total. */
    AGENT_MAX_TOOL_CALLS: z.coerce.number().int().min(1).max(8).default(4),
    /** Earlier messages sent to the model with each turn. */
    AGENT_HISTORY_MESSAGES: z.coerce.number().int().min(2).max(30).default(8),
    /** Longest one driver turn may take, end to end. The conversation's turn lock outlives it by a margin. */
    AGENT_TURN_TIMEOUT_MS: z.coerce.number().int().min(10_000).max(600_000).default(120_000),
    /** Chat turns a driver may send per minute. Each costs model time. */
    AGENT_TURNS_PER_MINUTE: z.coerce.number().int().min(1).max(60).default(10),
    /** Conversations, their messages and tool records are kept this many days after the conversation's last activity. */
    CONVERSATION_RETENTION_DAYS: z.coerce.number().int().min(1).max(365).default(30),
    /** How long a booking proposal can be approved, in seconds. Enforced by the agent service at approval time. */
    ACTION_TTL_SECONDS: z.coerce.number().int().min(60).max(3600).default(300),
    /** Longest wait for one model reply. A 3B model on a laptop can take a while on the first, cold call. */
    LLM_TIMEOUT_MS: z.coerce.number().int().min(1000).max(300_000).default(60_000),
    /** Longest wait for one EV Spot server call. */
    UPSTREAM_TIMEOUT_MS: z.coerce.number().int().min(500).max(60_000).default(8000),
    /** Longest wait for each dependency check in /ready. */
    READINESS_TIMEOUT_MS: z.coerce.number().int().min(200).max(30_000).default(3000),
    /**
     * The reverse proxies in front of this service, for req.ip: a hop count, or a comma-separated list of the proxies'
     * addresses / CIDR ranges / loopback, linklocal, uniquelocal. Unset: 1 hop in production, none otherwise.
     */
    TRUST_PROXY: z.string().optional(),
    /** Shared with the EV Spot server (its AGENT_SERVICE_KEY). Sent on every call so the server rate-limits per driver. */
    AGENT_SERVICE_KEY: z.string().min(32, "AGENT_SERVICE_KEY must be at least 32 characters").optional(),
    LOG_LEVEL: z.enum(["fatal", "error", "warn", "info", "debug", "trace", "silent"]).default("info"),
  })
  .superRefine((e, ctx) => {
    if (parseTrustProxy(e.TRUST_PROXY, e.NODE_ENV === "production") === null) {
      ctx.addIssue({
        code: "custom",
        path: ["TRUST_PROXY"],
        message: "TRUST_PROXY must be a hop count (0-5) or a comma-separated list of IP addresses, CIDR ranges, loopback, linklocal or uniquelocal",
      });
    }
    if (e.NODE_ENV !== "production") return;
    for (const key of ["MONGODB_URI", "EVSPOT_API_URL", "OLLAMA_URL", "AGENT_SERVICE_KEY"] as const) {
      if (!e[key]) ctx.addIssue({ code: "custom", path: [key], message: `${key} is required in production` });
    }
  });

export type AgentEnv = ReturnType<typeof parseEnv>;

/** Validates the environment. Throws a ZodError listing every bad variable. Pure, so tests can call it with any input. */
export function parseEnv(source: Record<string, string | undefined>) {
  const e = schema.parse(source);
  const isProd = e.NODE_ENV === "production";
  return {
    ...e,
    MONGODB_URI: e.MONGODB_URI ?? DEV_DEFAULTS.MONGODB_URI,
    EVSPOT_API_URL: stripSlash(e.EVSPOT_API_URL ?? DEV_DEFAULTS.EVSPOT_API_URL),
    OLLAMA_URL: stripSlash(e.OLLAMA_URL ?? DEV_DEFAULTS.OLLAMA_URL),
    trustProxy: parseTrustProxy(e.TRUST_PROXY, isProd)!,
    AGENT_SERVICE_KEY: e.AGENT_SERVICE_KEY ?? DEV_AGENT_SERVICE_KEY,
    isProd,
    isTest: e.NODE_ENV === "test",
  };
}

const stripSlash = (url: string): string => url.replace(/\/+$/, "");

const load = (): AgentEnv => {
  try {
    return parseEnv(process.env);
  } catch (error) {
    // Fail fast: a service with a bad environment must not start.
    console.error("Invalid environment:", error instanceof z.ZodError ? z.flattenError(error).fieldErrors : error);
    process.exit(1);
  }
};

export const env: AgentEnv = load();
