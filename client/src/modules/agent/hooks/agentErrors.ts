import axios from "axios";
import { parseApiError, wasShown } from "../../../utils/apiError";
import { AgentContractError, AgentInputError } from "../services/agent.service";
import { AGENT_ERROR_CODES } from "../types";

/** What went wrong, in the terms the chat has to act on. */
export type AgentErrorKind =
  | "network" // no answer (offline, server unreachable)
  | "timeout" // the client gave up waiting
  | "auth" // 401 that the session refresh could not fix
  | "blocked" // 403 ACCOUNT_BLOCKED (the shared client already signs the tab out)
  | "forbidden" // any other 403
  | "not_found" // 404: the conversation is gone or is not this driver's
  | "busy" // 409 CONVERSATION_BUSY
  | "closed" // 409 CONVERSATION_CLOSED
  | "too_many_conversations" // 409 TOO_MANY_CONVERSATIONS
  | "rate_limited" // 429
  | "unavailable" // 503: the assistant or EV Spot is down
  | "invalid_input" // 400, or a message that cannot be sent as written
  | "contract" // a success answer that does not match its schema
  | "server" // other 5xx
  | "unknown";

export interface AgentError {
  kind: AgentErrorKind;
  /** Safe to show: the agent service's own message (written for drivers), or one written here. */
  message: string;
  status?: number;
  code?: string;
  /** Whether sending the same message again can work. A failed send is retried with the same clientMessageId. */
  retryable: boolean;
  /** True when the shared client already showed this as a toast, so the chat need not repeat the text. */
  toastShown: boolean;
  /** For rate limits: seconds the server asked the client to wait, if it said. */
  retryAfterSec?: number;
}

const MAX_RETRY_AFTER_SEC = 3600;

/** Reads a header from axios' headers object (or a plain object), whatever the case of its name. */
function header(headers: unknown, name: string): string | undefined {
  if (!headers || typeof headers !== "object") return undefined;
  const h = headers as { get?: (n: string) => unknown } & Record<string, unknown>;
  const key = Object.keys(h).find((k) => k.toLowerCase() === name.toLowerCase());
  const raw = typeof h.get === "function" ? h.get(name) : key ? h[key] : undefined;
  return typeof raw === "string" ? raw : typeof raw === "number" ? String(raw) : undefined;
}

/**
 * How long the server asked the client to wait, in seconds: Retry-After (seconds or a date), else the `reset` of the
 * RateLimit header (draft-7: "limit=10, remaining=0, reset=42"). undefined when it said nothing usable.
 */
export function retryAfterSeconds(headers: unknown, nowMs: number = Date.now()): number | undefined {
  const clamp = (n: number) => Math.min(MAX_RETRY_AFTER_SEC, Math.max(1, Math.ceil(n)));
  const retryAfter = header(headers, "retry-after")?.trim();
  if (retryAfter) {
    if (/^\d+(\.\d+)?$/.test(retryAfter)) return clamp(Number(retryAfter));
    const at = Date.parse(retryAfter);
    if (Number.isFinite(at)) return clamp((at - nowMs) / 1000);
  }
  const reset = /(?:^|[,\s;])reset=(\d+)/.exec(header(headers, "ratelimit") ?? "");
  return reset ? clamp(Number(reset[1])) : undefined;
}

/** Turns anything a call can throw into the one shape the chat state keeps. Never throws. */
export function toAgentError(error: unknown, nowMs: number = Date.now()): AgentError {
  if (error instanceof AgentInputError) return { kind: "invalid_input", message: error.message, retryable: false, toastShown: false };
  if (error instanceof AgentContractError) return { kind: "contract", message: error.message, retryable: true, toastShown: false };
  if (axios.isCancel(error)) return { kind: "network", message: "The request was cancelled.", retryable: true, toastShown: false };

  const parsed = parseApiError(error);
  const base = { message: parsed.message, ...(parsed.status !== undefined ? { status: parsed.status } : {}), ...(parsed.code ? { code: parsed.code } : {}), toastShown: wasShown(error) };

  if (!axios.isAxiosError(error)) return { ...base, kind: "unknown", retryable: false };
  const res = error.response;
  if (!res) {
    const timedOut = error.code === "ECONNABORTED" || error.code === "ETIMEDOUT";
    return timedOut
      ? { ...base, kind: "timeout", message: "The assistant is taking too long to answer. Your message is kept: try again.", retryable: true }
      : { ...base, kind: "network", retryable: true };
  }

  const { status } = res;
  const code = parsed.code;
  if (status === 400) return { ...base, kind: "invalid_input", retryable: false };
  if (status === 401) return { ...base, kind: "auth", retryable: true };
  if (status === 403) return { ...base, kind: code === AGENT_ERROR_CODES.ACCOUNT_BLOCKED ? "blocked" : "forbidden", retryable: false };
  if (status === 404) return { ...base, kind: "not_found", retryable: false };
  if (status === 409) {
    if (code === AGENT_ERROR_CODES.CONVERSATION_BUSY) return { ...base, kind: "busy", retryable: true };
    if (code === AGENT_ERROR_CODES.CONVERSATION_CLOSED) return { ...base, kind: "closed", retryable: false };
    if (code === AGENT_ERROR_CODES.TOO_MANY_CONVERSATIONS) return { ...base, kind: "too_many_conversations", retryable: false };
    return { ...base, kind: "unknown", retryable: false };
  }
  if (status === 429) {
    const retryAfterSec = retryAfterSeconds(res.headers, nowMs);
    return { ...base, kind: "rate_limited", retryable: true, ...(retryAfterSec !== undefined ? { retryAfterSec } : {}) };
  }
  if (status === 503) return { ...base, kind: "unavailable", retryable: true };
  if (status >= 500) return { ...base, kind: "server", retryable: true };
  return { ...base, kind: "unknown", retryable: false };
}
