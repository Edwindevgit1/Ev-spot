import { Router } from "express";
import { ROUTES } from "../../../shared/constants/routes.js";
import { HealthController } from "../controllers/health.controller.js";
import type { IReadinessService } from "../interfaces/IReadinessService.js";

/** Probes for the orchestrator (Docker, Kubernetes, a load balancer). No session needed. */
export const createHealthRouter = (readiness: IReadinessService): Router => {
  const router = Router();
  const controller = new HealthController(readiness);
  router.get(ROUTES.HEALTH, controller.live);
  router.get(ROUTES.READY, controller.ready);
  return router;
};
