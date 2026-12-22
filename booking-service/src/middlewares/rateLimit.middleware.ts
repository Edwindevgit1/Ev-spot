import { isIPv6 } from "node:net";
import { ERROR_CODES } from "@/shared/constants/errorCodes";
import { COMMON_MESSAGES } from "@/shared/constants/messages";
import { StatusCode } from "@/shared/constants/statusCode";
import { AppError } from "@/shared/errors/AppError";
import type { IHttpRequest } from "@/interfaces/common/IHttpRequest";
import { ResponseError } from "./error.middleware";

const PRUNE_EVERY_MS = 60_000;

export interface RateLimit {
  /** Names the count. Not the request's path, which can be written in several ways. */
  name: string;
  /** Requests allowed per client address (per driver, for the agent service's calls) in the window. */
  limit: number;
  windowMs: number;
}

/**
 * Whose allowance an address uses. One home or company gets a whole IPv6 block, so its addresses count together (the first
 * 56 bits); otherwise a client could take a fresh address for every guess.
 */
export function addressKey(ip: string): string {
  const mapped = /^::ffff:(\d+\.\d+\.\d+\.\d+)$/i.exec(ip);
  if (mapped) return mapped[1]!;
  if (!isIPv6(ip)) return ip;
  const [head = "", tail] = ip.split("%")[0]!.split("::");
  const left = head ? head.split(":") : [];
  const right = tail ? tail.split(":") : [];
  const groups = tail === undefined ? left : [...left, ...Array<string>(Math.max(0, 8 - left.length - right.length)).fill("0"), ...right];
  const [a, b, c, d] = groups.map((g) => parseInt(g || "0", 16));
  return `${[a, b, c].map((g) => (g ?? 0).toString(16)).join(":")}:${((d ?? 0) & 0xff00).toString(16)}::/56`;
}

/**
 * Counts requests per route and client address in a fixed window. The counts are in this process's memory: right for one
 * instance. With several, each keeps its own, so a client could get up to N times the limit; move them to the shared Redis then.
 */
export class RateLimitMiddleware {
  private readonly _windows = new Map<string, { count: number; resetsAt: number }>();
  private _prunedAt = 0;

  constructor(
    /** Off in tests, so ordinary tests can repeat requests freely. */
    private _enabled: boolean,
    private _now: () => number = Date.now,
  ) {}

  check(req: IHttpRequest, { name, limit, windowMs }: RateLimit): void {
    if (!this._enabled) return;
    const now = this._now();
    this.prune(now);

    // Every agent call comes from the agent's one address, so by address all drivers would share one limit.
    const key = req.viaAgent && req.user ? `${name} agent-driver:${req.user.userId}` : `${name} ${addressKey(req.ip)}`;
    let window = this._windows.get(key);
    if (!window || window.resetsAt <= now) {
      window = { count: 0, resetsAt: now + windowMs };
      this._windows.set(key, window);
    }
    window.count += 1;
    if (window.count <= limit) return;

    const seconds = Math.ceil((window.resetsAt - now) / 1000);
    throw new ResponseError(new AppError(COMMON_MESSAGES.RATE_LIMITED, StatusCode.TOO_MANY_REQUESTS, ERROR_CODES.RATE_LIMITED), (res) => {
      res.headers.set("Retry-After", String(seconds));
      res.headers.set("RateLimit-Policy", `${limit};w=${Math.ceil(windowMs / 1000)}`);
      res.headers.set("RateLimit", `limit=${limit}, remaining=0, reset=${seconds}`);
    });
  }

  /** Forgets windows that are over, so memory does not grow with every address ever seen. */
  private prune(now: number): void {
    if (now - this._prunedAt < PRUNE_EVERY_MS) return;
    this._prunedAt = now;
    for (const [key, window] of this._windows) if (window.resetsAt <= now) this._windows.delete(key);
  }
}
