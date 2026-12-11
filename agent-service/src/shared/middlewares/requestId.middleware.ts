import { randomUUID } from "node:crypto";
import type { RequestHandler } from "express";

/** A caller-supplied id is kept only if it is short and plain; otherwise a new one is made. */
const SAFE_ID = /^[A-Za-z0-9._-]{8,64}$/;

/** Gives every request an id, returned in X-Request-Id and sent on to the EV Spot server, so one turn can be traced across both. */
export const requestId: RequestHandler = (req, res, next) => {
  const incoming = req.get("x-request-id");
  req.requestId = incoming && SAFE_ID.test(incoming) ? incoming : randomUUID();
  res.setHeader("x-request-id", req.requestId);
  next();
};
