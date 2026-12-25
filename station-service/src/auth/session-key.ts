import { ACCOUNT_KEY, ADMIN_SESSION_KEY, SESSION_ROLE_HEADER } from "./session-cookies";

/**
 * Which session a request belongs to: "admin", or a driver/owner account id, named in the header by the web app (or, for
 * the live stream, whose browser API cannot set headers, in ?session=).
 * With no header, use the first driver or owner session that has a cookie, so plain API clients keep working.
 * Admin is never guessed: a tab that has not signed in yet sends no header, and must not be taken for an admin
 * just because an admin is signed in elsewhere in the same browser. Returns null when there is nothing to use.
 */
export function resolveSessionKey(request: { headers: Record<string, unknown>; query: Record<string, unknown> }, cookies: Record<string, string>): string | null {
  const named = request.headers[SESSION_ROLE_HEADER] ?? request.query["session"];
  if (named === ADMIN_SESSION_KEY || (typeof named === "string" && ACCOUNT_KEY.test(named))) return named;
  for (const name of Object.keys(cookies)) {
    const match = /^ev_([a-f0-9]{24})_(access|refresh)$/.exec(name);
    if (match) return match[1]!;
  }
  return null;
}
