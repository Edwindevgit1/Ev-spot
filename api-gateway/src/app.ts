import express, { type Express } from "express";
import { SessionReader } from "./auth/session.ts";
import type { Env } from "./config/env.ts";
import { authenticate, authorize } from "./middlewares/access.ts";
import { cors } from "./middlewares/cors.ts";
import { errorHandler, noSuchAddress } from "./middlewares/errors.ts";
import { rateLimit, RateLimiter } from "./middlewares/rateLimit.ts";
import { requestContext } from "./middlewares/requestContext.ts";
import { requestLog } from "./middlewares/requestLog.ts";
import { findRoute } from "./middlewares/route.ts";
import { securityHeaders } from "./middlewares/securityHeaders.ts";
import type { Proxy } from "./proxy/proxy.ts";
import { apiRoutes } from "./routes/api.ts";
import { healthRoutes, type Lifecycle } from "./routes/health.ts";
import type { Logger } from "./utils/logger.ts";

export interface AppDependencies {
  env: Env;
  logger: Logger;
  proxy: Proxy;
  lifecycle: Lifecycle;
  /** Null: no limits, so ordinary tests can repeat requests freely. */
  limiter?: RateLimiter | null;
}

export const createLimiter = (env: Env): RateLimiter => new RateLimiter({ general: env.RATE_LIMIT_PER_MINUTE, signIn: env.RATE_LIMIT_SIGN_IN_PER_MINUTE, charger: env.RATE_LIMIT_CHARGER_PER_MINUTE });

/** The order is the policy: who is this from, where is it going, how often, who are they, may they; then the service. */
export function createApp({ env, logger, proxy, lifecycle, limiter = env.isTest ? null : createLimiter(env) }: AppDependencies): Express {
  const app = express();
  app.disable("x-powered-by");
  app.disable("etag");

  app.use(requestContext(logger, env.TRUST_PROXY_HOPS), securityHeaders);
  app.use(healthRoutes(env.services, lifecycle));
  app.use(requestLog, cors(env.CORS_ORIGINS));
  app.use("/api", findRoute, rateLimit(limiter), authenticate(new SessionReader(env.JWT_ACCESS_SECRET)), authorize, apiRoutes(env, proxy));
  app.use(noSuchAddress);
  app.use(errorHandler);
  return app;
}
