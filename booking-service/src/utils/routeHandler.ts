import type { NextResponse } from "next/server";
import type { ZodType } from "zod";
import { type Dependencies, getDependencies } from "@/config/dependencies";
import { getEnv } from "@/config/env";
import { identifyAgent } from "@/middlewares/agentService";
import { errorMiddleware } from "@/middlewares/error.middleware";
import type { RateLimit } from "@/middlewares/rateLimit.middleware";
import { validateRequest } from "@/middlewares/validate.middleware";
import type { Role } from "@/shared/constants/roles";
import type { IHttpRequest } from "@/interfaces/common/IHttpRequest";
import { toHttpRequest } from "./httpRequest";

export interface RouteOptions {
  /** Only another EV Spot service may call this: it must send the internal service key. */
  internal?: boolean;
  /** Needs a signed-in, not blocked account that has this role right now. */
  auth?: Role;
  rateLimit?: RateLimit;
  /** Zod schema for { body, query, params }. The controller gets the parsed body. */
  schema?: ZodType;
}

type Controller = (req: IHttpRequest) => Promise<NextResponse | Response>;
/** What Next.js passes a route.ts handler for an address with [segments]. */
type RouteContext = { params?: Promise<Record<string, string | string[]>> };

/**
 * Makes the function a Next.js route.ts exports: it runs the middlewares in a fixed order (who is calling, how often, is
 * the input valid), then the controller. Whatever any of them throws becomes this service's error response.
 * The dependencies are looked up per request, so `next build` can import a route without an environment.
 */
export const route =
  (pick: (deps: Dependencies) => Controller, options: RouteOptions = {}) =>
  async (request: Request, context?: RouteContext): Promise<Response> => {
    try {
      const deps = getDependencies();
      const raw = (await context?.params) ?? {};
      const params = Object.fromEntries(Object.entries(raw).map(([k, v]) => [k, Array.isArray(v) ? v.join("/") : v]));
      const req = await toHttpRequest(request, getEnv().TRUST_PROXY_HOPS, params);
      identifyAgent(req, getEnv().AGENT_SERVICE_KEY);
      if (options.internal) deps.internalServiceMiddleware.verify(req);
      if (options.auth) {
        await deps.authMiddleware.authenticate(req);
        deps.authMiddleware.authorize(req, options.auth);
      }
      if (options.rateLimit) deps.rateLimitMiddleware.check(req, options.rateLimit);
      if (options.schema) await validateRequest(req, options.schema);
      try {
        return await pick(deps)(req);
      } finally {
        // What this request changed is on the server's copy before it is answered, so the money report never sees a
        // payment without its booking. The timer is for when the server does not take it.
        if (request.method !== "GET") await deps.mirrorSync.flush();
      }
    } catch (error) {
      return errorMiddleware(error);
    }
  };
