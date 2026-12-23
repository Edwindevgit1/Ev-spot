import { ERROR_CODES, type ErrorCode, MESSAGES } from "../constants/errors.ts";

/** A failure the gateway answers itself. `headers` are added to that answer. */
export class GatewayError extends Error {
  readonly status: number;
  readonly code: ErrorCode;
  readonly headers: Record<string, string>;

  constructor(status: number, code: ErrorCode, message: string, headers: Record<string, string> = {}) {
    super(message);
    this.status = status;
    this.code = code;
    this.headers = headers;
  }
}

export const unauthenticated = () => new GatewayError(401, ERROR_CODES.UNAUTHENTICATED, MESSAGES.NOT_AUTHENTICATED);
export const forbidden = () => new GatewayError(403, ERROR_CODES.FORBIDDEN, MESSAGES.ACCESS_DENIED);
export const notFound = () => new GatewayError(404, ERROR_CODES.NOT_FOUND, MESSAGES.NOT_FOUND);
export const badAddress = () => new GatewayError(400, ERROR_CODES.BAD_REQUEST, MESSAGES.BAD_ADDRESS);
export const tooLarge = () => new GatewayError(413, ERROR_CODES.TOO_LARGE, MESSAGES.TOO_LARGE, { connection: "close" });
export const upstreamUnavailable = () => new GatewayError(502, ERROR_CODES.UPSTREAM_UNAVAILABLE, MESSAGES.UPSTREAM_UNAVAILABLE);
export const upstreamTimeout = () => new GatewayError(504, ERROR_CODES.UPSTREAM_TIMEOUT, MESSAGES.UPSTREAM_TIMEOUT);
