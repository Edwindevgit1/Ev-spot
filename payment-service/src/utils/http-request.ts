import { HttpStatus, type RawBodyRequest } from "@nestjs/common";
import type { NextFunction, Request, Response } from "express";
import { ERROR_CODES } from "../constants/error-codes";
import { COMMON_MESSAGES } from "../constants/messages";
import { AppError } from "./app-error";

const isJson = (contentType: string | undefined): boolean => /^application\/json\b/i.test(contentType ?? "");

/** How the bytes of a body are read (see parseJsonBody). Nothing this service accepts is larger. */
export const RAW_BODY = { type: (req: { method?: string; headers: { "content-type"?: string } }) => req.method !== "GET" && isJson(req.headers["content-type"]), limit: 10 * 1024 };

/**
 * The body, as JSON. Undefined when there is none or it is not sent as JSON: validation then refuses it. Its bytes are kept as
 * well (`rawBody`), because the gateways sign those.
 */
export function parseJsonBody(request: RawBodyRequest<Request>, _response: Response, next: NextFunction): void {
  const raw: unknown = request.body;
  request.body = undefined;
  if (!Buffer.isBuffer(raw) || raw.length === 0) return next();
  request.rawBody = raw;
  try {
    request.body = JSON.parse(raw.toString("utf8"));
  } catch {
    return next(new AppError(COMMON_MESSAGES.BAD_JSON, HttpStatus.BAD_REQUEST, ERROR_CODES.BAD_JSON));
  }
  next();
}

/** The query string: one value for each name, the first when it is given twice. */
export function parseQuery(text: string | null): Record<string, string> {
  const query = Object.create(null) as Record<string, string>;
  for (const [name, value] of new URLSearchParams(text ?? "")) query[name] ??= value;
  return query;
}

export function parseCookies(header: string | undefined): Record<string, string> {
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
 * This service must only be reachable through the proxy.
 */
export function clientAddress(request: Request, proxyHops: number): string {
  const chain = String(request.headers["x-forwarded-for"] ?? "")
    .split(",")
    .map((s) => s.trim())
    .filter(Boolean);
  return chain[Math.max(0, chain.length - proxyHops)] ?? request.socket.remoteAddress ?? "unknown";
}
