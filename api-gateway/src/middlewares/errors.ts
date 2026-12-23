import type { ErrorRequestHandler, RequestHandler } from "express";
import { ERROR_CODES, MESSAGES } from "../constants/errors.ts";
import { GatewayError, notFound } from "../errors/GatewayError.ts";

export const noSuchAddress: RequestHandler = () => {
  throw notFound();
};

/** Every failure of the gateway's own, in the shape the services use: { success, message, code }. */
export const errorHandler: ErrorRequestHandler = (error: unknown, _req, res, _next) => {
  if (!(error instanceof GatewayError)) res.locals.ctx.log.error({ err: error }, "Unhandled error");
  if (res.headersSent) return void res.destroy();
  const known = error instanceof GatewayError ? error : new GatewayError(500, ERROR_CODES.INTERNAL, MESSAGES.INTERNAL);
  res.set(known.headers).status(known.status).json({ success: false, message: known.message, code: known.code });
};
