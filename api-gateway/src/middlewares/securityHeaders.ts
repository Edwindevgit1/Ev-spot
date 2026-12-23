import type { RequestHandler } from "express";

/** On the gateway's own answers. The services set the same on theirs, and theirs win. */
const HEADERS = {
  "x-content-type-options": "nosniff",
  "x-frame-options": "DENY",
  "referrer-policy": "no-referrer",
  "content-security-policy": "default-src 'none'; frame-ancestors 'none'",
  "strict-transport-security": "max-age=31536000; includeSubDomains",
  "cache-control": "no-store",
};

export const securityHeaders: RequestHandler = (_req, res, next) => {
  res.setHeaders(new Headers(HEADERS));
  next();
};
