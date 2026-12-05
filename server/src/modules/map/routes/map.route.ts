import { Router } from "express";
import { authMiddleware, mapController } from "../../../shared/config/dependencies.js";
import { ROUTES } from "../../../shared/constants/routes.js";
import { rateLimiter } from "../../../shared/middlewares/rateLimit.middleware.js";
import { validateRequest } from "../../../shared/middlewares/validate.middleware.js";
import { routeSchema } from "../validations/map.validations.js";

const router = Router();

// Signed-in only, and capped per IP so one client cannot burn through the routing server.
router.get(ROUTES.MAP.ROUTE, authMiddleware.authenticate, rateLimiter(60, 60_000), validateRequest(routeSchema), mapController.getRoute);

export default router;
