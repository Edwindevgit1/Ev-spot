import type { IncomingMessage } from "node:http";
import jwt from "jsonwebtoken";
import { ACCOUNT_KEY, accessCookieName, ADMIN_SESSION_KEY, type Role, ROLES, SESSION_COOKIE, SESSION_ROLE_HEADER } from "../constants/session.ts";

/** Who the caller proved to be. */
export interface Identity {
  userId: string;
  role: Role;
}

export function parseCookies(header: string | undefined): Map<string, string> {
  const cookies = new Map<string, string>();
  for (const pair of (header ?? "").split(";")) {
    const at = pair.indexOf("=");
    if (at < 1) continue;
    const name = pair.slice(0, at).trim();
    // The first one wins, as in the services: a later duplicate cannot replace it.
    if (!cookies.has(name)) cookies.set(name, pair.slice(at + 1).trim());
  }
  return cookies;
}

/**
 * Which session a request is for, by the services' own rule (utils/sessionRole.ts in each): the one it names, or else the
 * first driver or owner session that has a cookie. Admin is never guessed. Null when there is nothing to use.
 */
export function sessionKey(req: IncomingMessage, cookies: Map<string, string>): string | null {
  const header = req.headers[SESSION_ROLE_HEADER];
  const named = (Array.isArray(header) ? header[0] : header) ?? new URLSearchParams((req.url ?? "").split("?")[1]).get("session");
  if (named === ADMIN_SESSION_KEY || (named && ACCOUNT_KEY.test(named))) return named;
  for (const name of cookies.keys()) {
    const match = SESSION_COOKIE.exec(name);
    if (match) return match[1]!;
  }
  return null;
}

/** Checks the access token of the request's session. The auth service issues it; nothing here ever does. */
export class SessionReader {
  readonly #secret: string;

  constructor(accessSecret: string) {
    this.#secret = accessSecret;
  }

  /** Null for a missing, expired, tampered or malformed token. */
  read(req: IncomingMessage): Identity | null {
    const cookies = parseCookies(req.headers.cookie);
    const key = sessionKey(req, cookies);
    const token = key ? cookies.get(accessCookieName(key)) : undefined;
    if (!token) return null;
    try {
      // The algorithm is pinned, so a forged "alg: none" token is never accepted.
      const payload = jwt.verify(token, this.#secret, { algorithms: ["HS256"] });
      if (typeof payload === "string" || typeof payload.sub !== "string" || !ACCOUNT_KEY.test(payload.sub)) return null;
      const role: unknown = payload["role"];
      return ROLES.includes(role as Role) ? { userId: payload.sub, role: role as Role } : null;
    } catch {
      return null;
    }
  }
}
