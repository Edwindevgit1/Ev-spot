import type { NextResponse } from "next/server";
import type { ZodType } from "zod";
import { type Dependencies, getDependencies } from "../config/dependencies";
import { getEnv } from "../config/env";
import type { Role } from "../constants/roles";
import type { IHttpRequest } from "../interfaces/common/IHttpRequest";
import { errorMiddleware } from "../middlewares/error.middleware";
import type { RateLimit } from "../middlewares/rateLimit.middleware";
import { validateRequest } from "../middlewares/validate.middleware";
import { toHttpRequest } from "./httpRequest";
import { withTrace } from "./traceContext";

export interface RouteOptions {
  /** Only another EV Spot service may call this: it must send the internal service key. */
  internal?: boolean;
  /** Reads or changes plans or their money: refused until the records from before this service are here (see ImportGate). */
  plans?: boolean;
  /** Needs a signed-in account that is not blocked. With a role: an account that has it right now. */
  auth?: boolean | Role;
  rateLimit?: RateLimit;
  /** Zod schema for { body, params, query }. The controller gets the parsed value. */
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
  (request: Request, context?: RouteContext): Promise<Response> =>
    withTrace(request.headers, async () => {
      try {
        const deps = getDependencies();
        const raw = (await context?.params) ?? {};
        const params = Object.fromEntries(Object.entries(raw).map(([k, v]) => [k, Array.isArray(v) ? v.join("/") : v]));
        const req = await toHttpRequest(request, getEnv().TRUST_PROXY_HOPS, params);
        if (options.internal) deps.internalServiceMiddleware.verify(req);
        if (options.auth) await deps.authMiddleware.authenticate(req);
        if (typeof options.auth === "string") deps.authMiddleware.authorize(req, options.auth);
        if (options.rateLimit) deps.rateLimitMiddleware.check(req, options.rateLimit);
        if (options.schema) await validateRequest(req, options.schema);
        if (options.plans) await deps.importGate.assertReady();
        return await pick(deps)(req);
      } catch (error) {
        return errorMiddleware(error);
      }
    });
