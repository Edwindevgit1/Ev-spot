import { randomUUID } from "node:crypto";
import type { RequestHandler } from "express";
import type { Identity } from "../auth/session.ts";
import { REQUEST_ID_HEADER } from "../constants/headers.ts";
import type { Route } from "../routes/routeTable.ts";
import { clientAddress } from "../utils/clientAddress.ts";
import type { Logger } from "../utils/logger.ts";

/** What the gateway knows about a request. Filled in step by step, by the middlewares below. */
export interface RequestContext {
  requestId: string;
  address: string;
  protocol: string;
  log: Logger;
  route: Route | null;
  identity: Identity | null;
}

declare module "express-serve-static-core" {
  interface Locals {
    ctx: RequestContext;
  }
}

/** The shape every EV Spot service accepts. Anything else, such as a value meant to forge log lines, is replaced. */
const REQUEST_ID = /^[A-Za-z0-9._-]{8,128}$/;

/** The trace the mesh's proxies record the request under (W3C Trace Context). Absent without them. */
const TRACEPARENT = /^[\da-f]{2}-([\da-f]{32})-/;

/** First: gives the request its id (the caller's own, when it sent a usable one) and works out where it came from. */
export const requestContext =
  (logger: Logger, proxyHops: number): RequestHandler =>
  (req, res, next) => {
    const given = req.get(REQUEST_ID_HEADER);
    const requestId = given && REQUEST_ID.test(given) ? given : randomUUID();
    const forwarded = proxyHops > 0 && req.get("x-forwarded-proto")?.split(",").at(-1)?.trim() === "https";
    res.setHeader(REQUEST_ID_HEADER, requestId);
    const traceId = TRACEPARENT.exec(req.get("traceparent") ?? "")?.[1];
    res.locals.ctx = {
      requestId,
      address: clientAddress(req, proxyHops),
      protocol: forwarded ? "https" : "http",
      log: logger.child({ requestId, ...(traceId && { traceId }) }),
      route: null,
      identity: null,
    };
    next();
  };
