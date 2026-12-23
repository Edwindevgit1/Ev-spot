import { Router } from "express";
import type { Env } from "../config/env.ts";
import { requestHeaders } from "../proxy/headers.ts";
import type { Proxy } from "../proxy/proxy.ts";
import { upstreamPath } from "./routeTable.ts";

/** Passes a request that got through to its service. Mounted under /api, which is taken off. */
export function apiRoutes(env: Pick<Env, "services" | "UPSTREAM_TIMEOUT_MS" | "AGENT_TIMEOUT_MS">, proxy: Proxy): Router {
  const router = Router();
  router.use(async (req, res) => {
    const { ctx } = res.locals;
    const route = ctx.route!;
    const origin = new URL(env.services[route.service]);
    const queryAt = req.url.indexOf("?");
    const query = queryAt === -1 ? "" : req.url.slice(queryAt);
    await proxy.forward(
      req,
      res,
      {
        origin,
        path: upstreamPath(route, req.path) + query,
        headers: requestHeaders(req.headers, route, origin, ctx),
        timeoutMs: route.service === "agent" ? env.AGENT_TIMEOUT_MS : env.UPSTREAM_TIMEOUT_MS,
      },
      ctx.log.child({ upstream: route.service }),
    );
  });
  return router;
}
