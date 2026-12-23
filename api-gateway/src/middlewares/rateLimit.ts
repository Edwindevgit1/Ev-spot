import type { RequestHandler } from "express";
import type { SharedCounts } from "../config/redis.ts";
import { ERROR_CODES, MESSAGES } from "../constants/errors.ts";
import { GatewayError } from "../errors/GatewayError.ts";
import { addressKey } from "../utils/clientAddress.ts";

const WINDOW_MS = 60_000;

export interface Limits {
  general: number;
  signIn: number;
  charger: number;
}

/** One request too many: the limit, and how many seconds to wait. */
export interface Over {
  limit: number;
  seconds: number;
}

/**
 * A ceiling on what one client address may send in a minute. It protects the services as a whole; each still has its own,
 * tighter limits on what is worth guessing at or expensive.
 */
export interface Limiter {
  /** Counts one request. Null when it is within the limit. */
  hit(group: keyof Limits, address: string): Over | null | Promise<Over | null>;
  close?(): void;
}

/** Counts in this process's memory, in one-minute windows. Right for one gateway: of several, each would allow the whole limit. */
export class RateLimiter implements Limiter {
  readonly #windows = new Map<string, { count: number; resetsAt: number }>();
  readonly #limits: Limits;
  readonly #now: () => number;
  #prunedAt = 0;

  constructor(limits: Limits, now: () => number = Date.now) {
    this.#limits = limits;
    this.#now = now;
  }

  hit(group: keyof Limits, address: string): Over | null {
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

/** Counts in Redis, so that several gateways keep one count. While Redis does not answer, each goes on by itself, in memory. */
export class SharedRateLimiter implements Limiter {
  readonly #limits: Limits;
  readonly #counts: SharedCounts;
  readonly #alone: RateLimiter;

  constructor(limits: Limits, counts: SharedCounts, alone = new RateLimiter(limits)) {
    this.#limits = limits;
    this.#counts = counts;
    this.#alone = alone;
  }

  async hit(group: keyof Limits, address: string): Promise<Over | null> {
    const limit = this.#limits[group];
    const wait = await this.#counts.count(`evspot:gateway:rate:${group}:${addressKey(address)}`, limit, WINDOW_MS);
    if (wait === null) return this.#alone.hit(group, address);
    return wait > 0 ? { limit, seconds: Math.ceil(wait / 1000) } : null;
  }

  close(): void {
    this.#counts.close();
  }
}

/** Before the token is looked at, so guessing at tokens is limited too. Null: no limits (automated tests). */
export const rateLimit =
  (limiter: Limiter | null): RequestHandler =>
  async (_req, res, next) => {
    const { route, address } = res.locals.ctx;
    const group = route?.limit === "sign-in" ? "signIn" : (route?.limit ?? "general");
    const over = await limiter?.hit(group, address);
    if (!over) return next();
    throw new GatewayError(429, ERROR_CODES.RATE_LIMITED, MESSAGES.RATE_LIMITED, {
      "retry-after": String(over.seconds),
      "ratelimit-policy": `${over.limit};w=${WINDOW_MS / 1000}`,
      ratelimit: `limit=${over.limit}, remaining=0, reset=${over.seconds}`,
    });
  };
