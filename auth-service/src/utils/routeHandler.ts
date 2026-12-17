import type { NextResponse } from "next/server";
import type { ZodType } from "zod";
import { type Dependencies, getDependencies } from "@/config/dependencies";
import { getEnv } from "@/config/env";
import type { IHttpRequest } from "@/interfaces/common/IHttpRequest";
import { errorMiddleware } from "@/middlewares/error.middleware";
import type { RateLimit } from "@/middlewares/rateLimit.middleware";
import { validateRequest } from "@/middlewares/validate.middleware";
import type { Role } from "@/models/user/user.model";
import { toHttpRequest } from "./httpRequest";

export interface RouteOptions {
  /** Only the server may call this: it must send the internal service key. */
  internal?: boolean;
  /** Needs a signed-in account. With a role: an account that has it right now. */
  auth?: boolean | Role;
  rateLimit?: RateLimit;
  /** Zod schema for { body }. The controller gets the parsed value. */
  schema?: ZodType;
}

type Controller = (req: IHttpRequest) => Promise<NextResponse>;

/**
 * Makes the function a Next.js route.ts exports: it runs the middlewares in a fixed order (who is calling, how often, is
 * the input valid), then the controller. Whatever any of them throws becomes this service's error response.
 * The dependencies are looked up per request, so `next build` can import a route without an environment.
 */
export const route =
  (pick: (deps: Dependencies) => Controller, options: RouteOptions = {}) =>
  async (request: Request): Promise<Response> => {
    try {
      const deps = getDependencies();
      const req = await toHttpRequest(request, getEnv().TRUST_PROXY_HOPS);
      if (options.internal) deps.internalServiceMiddleware.verify(req);
      if (options.auth) await deps.authMiddleware.authenticate(req);
      if (typeof options.auth === "string") deps.authMiddleware.authorize(req, options.auth);
      if (options.rateLimit) deps.rateLimitMiddleware.check(req, options.rateLimit);
      if (options.schema) await validateRequest(req, options.schema);
      return await pick(deps)(req);
    } catch (error) {
      return errorMiddleware(error);
    }
  };
