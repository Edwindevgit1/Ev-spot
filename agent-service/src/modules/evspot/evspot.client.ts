import { AGENT_KEY_HEADER, EVSPOT_ROUTES } from "../../shared/constants/routes.js";
import type { APIResponse } from "../../shared/utils/ResponseHelper.js";
import { EvSpotApiError, EvSpotUnavailableError } from "./errors.js";
import type { EvSpotRequest, IEvSpotClient } from "./interfaces/IEvSpotClient.js";
import { turnSignal } from "../../shared/utils/turnDeadline.js";

/** Paths are fixed strings in this service's code, with ids encoded. This rejects anything that could change the target. */
const SAFE_PATH = /^(?:\/[A-Za-z0-9._~%-]+)+\/?$/;

/** True when no segment is, once decoded, "." or ".." or holds a slash: the URL parser would resolve those (even as %2e%2e). */
const safeSegments = (path: string): boolean =>
  path
    .split("/")
    .slice(1)
    .every((seg) => {
      let decoded: string;
      try {
        decoded = decodeURIComponent(seg);
      } catch {
        return false;
      }
      return decoded !== "." && decoded !== ".." && !/[/\\]/.test(decoded);
    });

const isTimeout = (e: unknown): boolean => e instanceof DOMException && (e.name === "TimeoutError" || e.name === "AbortError");

/**
 * HTTP client for the EV Spot server. Server-to-server: no CORS, no browser.
 * - Every call has a timeout, and one made during a chat turn also ends at the turn's deadline.
 * - Redirects are refused, so a relayed session cookie can never follow a redirect to another host.
 * - Every call carries the agent key (X-EvSpot-Agent-Key). It grants nothing; the driver's own session still decides.
 * - Responses must have the EV Spot shape ({ success, message, data }); anything else counts as unavailable.
 */
export class EvSpotClient implements IEvSpotClient {
  constructor(
    private _baseUrl: string,
    private _timeoutMs: number,
    /** Shared with the EV Spot server. Identifies this service, so the server rate-limits its calls per driver. */
    private _agentKey?: string,
    private _fetch: typeof fetch = globalThis.fetch,
  ) {}

  async request<T>(req: EvSpotRequest): Promise<T> {
    if (!SAFE_PATH.test(req.path) || !safeSegments(req.path)) throw new Error(`Unsafe EV Spot path: ${req.path}`);
    const url = new URL(this._baseUrl + req.path);
    for (const [k, v] of Object.entries(req.query ?? {})) if (v !== undefined) url.searchParams.set(k, String(v));

    const headers: Record<string, string> = {
      accept: "application/json",
      "user-agent": "evspot-agent-service",
      ...(this._agentKey ? { [AGENT_KEY_HEADER]: this._agentKey } : {}),
      ...(req.requestId ? { "x-request-id": req.requestId } : {}),
      ...(req.body !== undefined ? { "content-type": "application/json" } : {}),
      ...(req.credentials ? req.credentials.headers() : {}),
    };

    const own = AbortSignal.timeout(req.timeoutMs ?? this._timeoutMs);
    const turn = turnSignal();

    let res: Response;
    try {
      res = await this._fetch(url, {
        method: req.method ?? "GET",
        headers,
        ...(req.body !== undefined ? { body: JSON.stringify(req.body) } : {}),
        redirect: "error",
        signal: turn ? AbortSignal.any([own, turn]) : own,
      });
    } catch (e) {
      throw new EvSpotUnavailableError(isTimeout(e) ? "timeout" : "network");
    }

    let body: APIResponse<T> | undefined;
    try {
      body = (await res.json()) as APIResponse<T>;
    } catch (e) {
      if (isTimeout(e)) throw new EvSpotUnavailableError("timeout");
      body = undefined;
    }

    if (res.status >= 500) throw new EvSpotUnavailableError("server_error", res.status);
    if (!body || typeof body !== "object" || typeof body.success !== "boolean") throw new EvSpotUnavailableError("bad_response", res.status);
    if (!res.ok || !body.success) {
      if (res.status >= 400 && res.status < 500) throw new EvSpotApiError(res.status, body.code, typeof body.message === "string" ? body.message : "Request failed.");
      throw new EvSpotUnavailableError("bad_response", res.status);
    }
    return body.data as T;
  }

  async health(timeoutMs?: number): Promise<void> {
    await this.request<unknown>({ path: EVSPOT_ROUTES.HEALTH, ...(timeoutMs ? { timeoutMs } : {}) });
  }
}
