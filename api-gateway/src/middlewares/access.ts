import type { RequestHandler } from "express";
import type { SessionReader } from "../auth/session.ts";
import { forbidden, unauthenticated } from "../errors/GatewayError.ts";

/**
 * Reads the access token. On a protected route it has to be valid: the web app answers the 401 by refreshing the session.
 * On a public one it only says who is calling, if anyone.
 */
export const authenticate =
  (sessions: SessionReader): RequestHandler =>
  (req, res, next) => {
    const { ctx } = res.locals;
    ctx.identity = sessions.read(req);
    if (!ctx.identity && ctx.route?.access !== "public") throw unauthenticated();
    next();
  };

/**
 * The role in the token, which is as old as the token (15 minutes at most). The service then checks the account itself, so a
 * blocked account or an admin who was just demoted gets no further there.
 */
export const authorize: RequestHandler = (_req, res, next) => {
  const { route, identity } = res.locals.ctx;
  const needsRole = route !== null && route.access !== "public" && route.access !== "session";
  if (needsRole && identity?.role !== route.access) throw forbidden();
  next();
};
