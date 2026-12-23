import type { IncomingMessage } from "node:http";
import { isIPv6 } from "node:net";

const plain = (ip: string) => /^::ffff:(\d+\.\d+\.\d+\.\d+)$/i.exec(ip)?.[1] ?? ip;

/**
 * The client's address. Each proxy appends the address that called it to X-Forwarded-For, so with N trusted proxies the
 * N-th entry from the end is what the outermost of them saw. Anything before it was written by the client and is ignored.
 */
export function clientAddress(req: IncomingMessage, proxyHops: number): string {
  const forwarded = req.headers["x-forwarded-for"];
  const chain = (Array.isArray(forwarded) ? forwarded.join(",") : (forwarded ?? ""))
    .split(",")
    .map((s) => s.trim())
    .filter(Boolean);
  chain.push(req.socket.remoteAddress ?? "unknown");
  return plain(chain[Math.max(0, chain.length - 1 - proxyHops)]!);
}

/**
 * Whose allowance an address uses. One home or company gets a whole IPv6 block, so its addresses count together (the first
 * 56 bits); otherwise a client could take a fresh address for every request.
 */
export function addressKey(ip: string): string {
  if (!isIPv6(ip)) return ip;
  const [head = "", tail] = ip.split("%")[0]!.split("::");
  const left = head ? head.split(":") : [];
  const right = tail ? tail.split(":") : [];
  const groups = tail === undefined ? left : [...left, ...Array<string>(Math.max(0, 8 - left.length - right.length)).fill("0"), ...right];
  const [a = 0, b = 0, c = 0, d = 0] = groups.map((g) => parseInt(g || "0", 16));
  return `${[a, b, c, d & 0xff00].map((g) => g.toString(16)).join(":")}::/56`;
}
