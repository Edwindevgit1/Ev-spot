import { ACCOUNT_KEY, ADMIN_SESSION_KEY, SESSION_ROLE_HEADER } from "@/shared/constants/cookies";
import type { IHttpRequest } from "@/interfaces/common/IHttpRequest";

/**
 * Which session a request belongs to: "admin", or a driver/owner account id, named in the header by the web app (or, for
 * the live stream, whose browser API cannot set headers, in ?session=).
 * With no header, use the first driver or owner session that has a cookie, so plain API clients keep working.
 * Admin is never guessed: a tab that has not signed in yet sends no header, and must not be taken for an admin
 * just because an admin is signed in elsewhere in the same browser. Returns null when there is nothing to use.
 */
export function resolveSessionKey(req: IHttpRequest): string | null {
  const header = req.headers.get(SESSION_ROLE_HEADER) ?? req.query.get("session");
  if (header === ADMIN_SESSION_KEY || (header && ACCOUNT_KEY.test(header))) return header;
  for (const name of Object.keys(req.cookies)) {
    const match = /^ev_([a-f0-9]{24})_(access|refresh)$/.exec(name);
    if (match) return match[1]!;
  }
  return null;
}
