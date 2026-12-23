import type { RequestHandler } from "express";
import { ERROR_CODES, MESSAGES } from "../constants/errors.ts";
import { GatewayError } from "../errors/GatewayError.ts";
import { addressKey } from "../utils/clientAddress.ts";

const WINDOW_MS = 60_000;

export interface Limits {
  general: number;
  signIn: number;
  charger: number;
}

/**
 * A ceiling on what one client address may send, in one-minute windows. It protects the services as a whole; each still has
 * its own, tighter limits on what is worth guessing at or expensive.
 *
 * The counts are in this process's memory, as in the services: EV Spot runs no Redis. With several gateways each keeps its
 * own, so a client could get up to N times the limit.
 */
export class RateLimiter {
  readonly #windows = new Map<string, { count: number; resetsAt: number }>();
  readonly #limits: Limits;
  readonly #now: () => number;
  #prunedAt = 0;

  constructor(limits: Limits, now: () => number = Date.now) {
    this.#limits = limits;
    this.#now = now;
  }

  /** Counts one request. Returns how many seconds to wait when it is one too many, or null. */
  hit(group: keyof Limits, address: string): { limit: number; seconds: number } | null {
    const now = this.#now();
    this.#prune(now);
    const key = `${group} ${addressKey(address)}`;
    let window = this.#windows.get(key);
    if (!window || window.resetsAt <= now) this.#windows.set(key, (window = { count: 0, resetsAt: now + WINDOW_MS }));
    window.count += 1;
    const limit = this.#limits[group];
    return window.count <= limit ? null : { limit, seconds: Math.ceil((window.resetsAt - now) / 1000) };
  }

  /** Forgets windows that are over, so memory does not grow with every address ever seen. */
  #prune(now: number): void {
    if (now - this.#prunedAt < WINDOW_MS) return;
    this.#prunedAt = now;
    for (const [key, window] of this.#windows) if (window.resetsAt <= now) this.#windows.delete(key);
  }
}

/** Before the token is looked at, so guessing at tokens is limited too. Null: no limits (automated tests). */
export const rateLimit =
  (limiter: RateLimiter | null): RequestHandler =>
  (_req, res, next) => {
    const { route, address } = res.locals.ctx;
    const group = route?.limit === "sign-in" ? "signIn" : (route?.limit ?? "general");
    const over = limiter?.hit(group, address);
    if (!over) return next();
    throw new GatewayError(429, ERROR_CODES.RATE_LIMITED, MESSAGES.RATE_LIMITED, {
      "retry-after": String(over.seconds),
      "ratelimit-policy": `${over.limit};w=${WINDOW_MS / 1000}`,
      ratelimit: `limit=${over.limit}, remaining=0, reset=${over.seconds}`,
    });
  };
