import type { UpstreamCredentials } from "../../auth/session/UpstreamCredentials.js";

export type HttpMethod = "GET" | "POST" | "PUT" | "PATCH" | "DELETE";

export interface EvSpotRequest {
  method?: HttpMethod;
  /** An EV Spot server path such as "/auth/me". Fixed by this service's code, never taken from the model or the browser. */
  path: string;
  query?: Record<string, string | number | boolean | undefined>;
  body?: unknown;
  /** The driver to act as. Omit only for public endpoints such as /health. */
  credentials?: UpstreamCredentials;
  /** Correlates this call with the driver's request in both services' logs. */
  requestId?: string;
  timeoutMs?: number;
}

/** The EV Spot server's HTTP API, as this service uses it. */
export interface IEvSpotClient {
  /** Calls one endpoint and returns its `data`. Throws EvSpotApiError (4xx) or EvSpotUnavailableError. */
  request<T>(req: EvSpotRequest): Promise<T>;
  /** Resolves when GET /health answers. Throws EvSpotUnavailableError otherwise. */
  health(timeoutMs?: number): Promise<void>;
}
