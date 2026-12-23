import { ERROR_CODES } from "../constants/errorCodes";
import { COMMON_MESSAGES } from "../constants/messages";
import { StatusCode } from "../constants/statusCode";
import { AppError } from "../errors/AppError";
import type { IHttpRequest } from "../interfaces/common/IHttpRequest";

/** Nothing this service accepts is larger. */
const MAX_BODY_BYTES = 10 * 1024;

export function parseCookies(header: string | null): Record<string, string> {
  const cookies: Record<string, string> = {};
  for (const pair of (header ?? "").split(";")) {
    const part = pair.trim();
    const at = part.indexOf("=");
    if (at < 1) continue;
    const name = part.slice(0, at).trimEnd();
    // The first one wins, as in Express: a later duplicate cannot replace it.
    if (!Object.hasOwn(cookies, name)) cookies[name] = part.slice(at + 1).trim();
  }
  return cookies;
}

/**
 * The client's address. Every proxy appends the address it was called from to X-Forwarded-For, so with N proxies the N-th
 * entry from the end is the one the outermost of them saw; anything before it was written by the client and is ignored.
 * Next.js fills the header in itself when there is no proxy. This service must only be reachable through the proxy.
 */
export function clientAddress(headers: Headers, proxyHops: number): string {
  const chain = (headers.get("x-forwarded-for") ?? "")
    .split(",")
    .map((s) => s.trim())
    .filter(Boolean);
  return chain[Math.max(0, chain.length - proxyHops)] ?? "unknown";
}

/** The body, as JSON, and its bytes. Undefined when there is none or it is not sent as JSON: validation then refuses it. */
async function readJson(request: Request): Promise<{ body: unknown; raw?: Buffer }> {
  if (!request.body || !/^application\/json\b/i.test(request.headers.get("content-type") ?? "")) return { body: undefined };
  // Counted while reading, so a wrong or missing Content-Length cannot get a large body in.
  const chunks: Uint8Array[] = [];
  let size = 0;
  for await (const chunk of request.body as unknown as AsyncIterable<Uint8Array>) {
    size += chunk.byteLength;
    if (size > MAX_BODY_BYTES) throw new AppError(COMMON_MESSAGES.TOO_LARGE, 413, ERROR_CODES.BAD_JSON);
    chunks.push(chunk);
  }
  if (size === 0) return { body: undefined };
  const raw = Buffer.concat(chunks);
  try {
    return { body: JSON.parse(raw.toString("utf8")), raw };
  } catch {
    throw new AppError(COMMON_MESSAGES.BAD_JSON, StatusCode.BAD_REQUEST, ERROR_CODES.BAD_JSON);
  }
}

export async function toHttpRequest(request: Request, proxyHops: number, params: Record<string, string> = {}): Promise<IHttpRequest> {
  const { body, raw } = request.method === "GET" ? { body: undefined, raw: undefined } : await readJson(request);
  return {
    params,
    query: new URL(request.url).searchParams,
    signal: request.signal,
    headers: request.headers,
    cookies: parseCookies(request.headers.get("cookie")),
    ip: clientAddress(request.headers, proxyHops),
    body,
    rawBody: raw,
  };
}
