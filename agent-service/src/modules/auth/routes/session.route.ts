import { Router } from "express";
import { SessionController } from "../controllers/session.controller.js";

/** GET /session. Mounted by app.ts behind the driver guards, like every driver route. */
export const createSessionRouter = (): Router => {
  const router = Router();
  const controller = new SessionController();
  router.get("/", controller.get);
  return router;
};
