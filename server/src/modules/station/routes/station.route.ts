import { Router } from "express";
import { authMiddleware, stationController } from "../../../shared/config/dependencies.js";
import { rateLimiter } from "../../../shared/middlewares/rateLimit.middleware.js";
import { validateRequest } from "../../../shared/middlewares/validate.middleware.js";
import { createStationSchema, updateStationSchema } from "../validations/station.validations.js";

const router = Router();

// The signed-in owner's own stations only.
router.use(authMiddleware.authenticate);

router.get("/", stationController.listMine);
router.post("/", rateLimiter(30, 15 * 60_000), validateRequest(createStationSchema), stationController.create);
router.patch("/:id", rateLimiter(60, 15 * 60_000), validateRequest(updateStationSchema), stationController.update);
router.post("/:id/resubmit", rateLimiter(30, 15 * 60_000), stationController.resubmit);
router.delete("/:id", rateLimiter(30, 15 * 60_000), stationController.remove);

export default router;
