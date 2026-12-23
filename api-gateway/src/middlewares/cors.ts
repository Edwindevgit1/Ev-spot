import type { RequestHandler } from "express";

const METHODS = "GET,HEAD,POST,PUT,PATCH,DELETE";
const REQUEST_HEADERS = "content-type,x-session-role,x-request-id";
const EXPOSED_HEADERS = "x-request-id,retry-after,ratelimit,ratelimit-policy";

/**
 * Lets the named web origins call the gateway with their cookies. Any other origin gets no permission, so its browser keeps
 * the answer from it (and SameSite=Lax cookies are not sent with a request from another site in the first place).
 */
export const cors = (origins: readonly string[]): RequestHandler => {
  const allowed = new Set(origins);
  return (req, res, next) => {
    const origin = req.get("origin");
    if (allowed.size > 0) res.vary("Origin");
    const permitted = origin !== undefined && allowed.has(origin);
    if (permitted) {
      res.setHeader("access-control-allow-origin", origin);
      res.setHeader("access-control-allow-credentials", "true");
      res.setHeader("access-control-expose-headers", EXPOSED_HEADERS);
    }
    // A preflight asks for permission only. It has no session, and no service needs to see it.
    if (req.method !== "OPTIONS" || !req.get("access-control-request-method")) return next();
    if (permitted) {
      res.setHeader("access-control-allow-methods", METHODS);
      res.setHeader("access-control-allow-headers", REQUEST_HEADERS);
      res.setHeader("access-control-max-age", "600");
    }
    res.status(204).end();
  };
};
