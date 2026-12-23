import { Router } from "express";
import { SERVICE_NAMES, type ServiceName } from "../constants/services.ts";

const PROBE_TIMEOUT_MS = 2_000;

export interface Lifecycle {
  stopping: boolean;
}

const isUp = async (origin: string): Promise<boolean> => {
  try {
    const res = await fetch(`${origin}/health`, { signal: AbortSignal.timeout(PROBE_TIMEOUT_MS), redirect: "error" });
    await res.body?.cancel();
    return res.ok;
  } catch {
    return false;
  }
};

/**
 * For the orchestrator. Outside /api, so the proxy in front of the gateway does not make them public.
 *   /health    the process answers.
 *   /ready     it takes requests. One service being down does not count against it: the others still have to be reached.
 *   /services  which services answer, for a person or a monitor.
 */
export function healthRoutes(services: Record<ServiceName, string>, lifecycle: Lifecycle): Router {
  const router = Router();
  router.get("/health", (_req, res) => {
    res.json({ success: true, message: "EV Spot API gateway is live", data: { service: "ev-spot-api-gateway", status: "ok" } });
  });
  router.get("/ready", (_req, res) => {
    const ready = !lifecycle.stopping;
    res.status(ready ? 200 : 503).json({ success: true, message: ready ? "Ready" : "Stopping", data: { ready } });
  });
  router.get("/services", async (_req, res) => {
    const up = await Promise.all(SERVICE_NAMES.map((name) => isUp(services[name])));
    const all = up.every(Boolean);
    const checks = Object.fromEntries(SERVICE_NAMES.map((name, i) => [name, { status: up[i] ? "up" : "down" }]));
    res.status(all ? 200 : 503).json({ success: true, message: all ? "Every service answers" : "Some services do not answer", data: { checks } });
  });
  return router;
}
