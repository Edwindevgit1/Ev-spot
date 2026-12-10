import { Router } from "express";
import { authMiddleware, favoriteController } from "../../../shared/config/dependencies.js";
import { rateLimiter } from "../../../shared/middlewares/rateLimit.middleware.js";

const router = Router();

// Drivers only. Station owners and admins do not save stations.
router.use(authMiddleware.authenticate, authMiddleware.authorize("user"));

router.get("/", favoriteController.list);
// PUT and DELETE are idempotent: saving twice or removing twice is the same as once.
router.put("/:stationId", rateLimiter(60, 15 * 60_000), favoriteController.add);
router.delete("/:stationId", rateLimiter(60, 15 * 60_000), favoriteController.remove);

export default router;
