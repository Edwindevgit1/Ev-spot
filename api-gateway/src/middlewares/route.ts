import type { RequestHandler } from "express";
import { badAddress, notFound } from "../errors/GatewayError.ts";
import { matchRoute } from "../routes/routeTable.ts";
import { isSafePath } from "../routes/safePath.ts";

/** Finds the service for an address under /api. */
export const findRoute: RequestHandler = (req, res, next) => {
  if (!isSafePath(req.path)) throw badAddress();
  res.locals.ctx.route = matchRoute(req.path);
  if (!res.locals.ctx.route) throw notFound();
  next();
};
