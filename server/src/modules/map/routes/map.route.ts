import { Router } from "express";
import { authMiddleware, mapController, stationMapController } from "../../../shared/config/dependencies.js";
import { ROUTES } from "../../../shared/constants/routes.js";
import { rateLimiter } from "../../../shared/middlewares/rateLimit.middleware.js";
import { validateRequest } from "../../../shared/middlewares/validate.middleware.js";
import { routeSchema } from "../validations/map.validations.js";
import { approvedInBoxSchema } from "../../station/validations/station.validations.js";

const router = Router();

// Signed-in only, and capped per IP so one client cannot burn through the routing server.
router.get(ROUTES.MAP.ROUTE, authMiddleware.authenticate, rateLimiter(60, 60_000), validateRequest(routeSchema), mapController.getRoute);
// Approved charging stations in the visible part of the map. Only approved stations ever leave the server.
router.get(ROUTES.MAP.STATIONS, authMiddleware.authenticate, rateLimiter(120, 60_000), validateRequest(approvedInBoxSchema), stationMapController.listApprovedInBox);

export default router;
