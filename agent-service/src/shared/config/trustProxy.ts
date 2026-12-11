// Same rules as the EV Spot server (server/src/shared/config/trustProxy.ts). Each service is deployed on its own, so each has its copy.
import { isIP } from "node:net";

/** Named ranges Express understands in "trust proxy". */
const NAMED = new Set(["loopback", "linklocal", "uniquelocal"]);

/** What Express's "trust proxy" setting gets: a hop count, or the exact proxies (addresses, CIDR ranges, named ranges). */
export type TrustProxy = number | string[];

const validEntry = (entry: string): boolean => {
  if (NAMED.has(entry)) return true;
  const [address = "", prefix, ...rest] = entry.split("/");
  const family = isIP(address);
  if (!family || rest.length) return false;
  if (prefix === undefined) return true;
  if (!/^\d{1,3}$/.test(prefix)) return false;
  return Number(prefix) <= (family === 4 ? 32 : 128);
};

/**
 * Reads TRUST_PROXY: the proxies in front of this service, so req.ip (and the per-address rate limit) uses the client
 * address a trusted proxy reported, and never one a client made up.
 *
 * - Unset: 1 hop in production (behind one reverse proxy), none otherwise.
 * - A number: that many hops. Only safe if this service cannot be reached except through those proxies.
 * - A list ("loopback,10.0.0.0/8,172.16.0.5"): X-Forwarded-For is believed only on connections that come from these
 *   addresses. A client that reaches this service directly cannot choose its own address.
 *
 * Returns null when the value is not valid.
 */
export function parseTrustProxy(raw: string | undefined, isProd: boolean): TrustProxy | null {
  const value = raw?.trim();
  if (!value) return isProd ? 1 : 0;
  if (/^\d+$/.test(value)) {
    const hops = Number(value);
    return hops <= 5 ? hops : null;
  }
  const entries = value
    .split(",")
    .map((s) => s.trim())
    .filter(Boolean);
  return entries.length > 0 && entries.every(validEntry) ? entries : null;
}
