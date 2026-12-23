import type { TokenPayload } from "../service/auth/ITokenService";

/** What a controller or middleware may read of a request. Built once per request by utils/routeHandler.ts. */
export interface IHttpRequest {
  headers: Headers;
  cookies: Readonly<Record<string, string>>;
  /** The dynamic parts of the address, e.g. { id } for /admin/users/[id]. */
  params: Readonly<Record<string, string>>;
  /** The query string. */
  query: URLSearchParams;
  /** Aborted when the client goes away: a long answer (the live stream) stops then. */
  signal: AbortSignal;
  /** The client's address, as the outermost trusted proxy reported it. */
  ip: string;
  /** The parsed JSON. After validation: the checked value, with the schema's trimming and defaults applied. */
  body: unknown;
  /** The body exactly as it was sent: a webhook's signature is computed over these bytes. Only when it was sent as JSON. */
  rawBody?: Buffer;
  /** Set by AuthMiddleware.authenticate. */
  user?: TokenPayload;
}
