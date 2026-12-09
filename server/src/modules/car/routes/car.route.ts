import { Router } from "express";
import { authMiddleware, carController } from "../../../shared/config/dependencies.js";
import { rateLimiter } from "../../../shared/middlewares/rateLimit.middleware.js";
import { validateRequest } from "../../../shared/middlewares/validate.middleware.js";
import { createCarSchema, nearbyQuerySchema, updateCarSchema } from "../validations/car.validations.js";

const router = Router();

// Everything here is the signed-in driver's own cars. Station owners and admins do not have cars.
router.use(authMiddleware.authenticate, authMiddleware.authorize("user"));

router.get("/", carController.list);
router.post("/", rateLimiter(30, 15 * 60_000), validateRequest(createCarSchema), carController.add);
router.patch("/:id", rateLimiter(60, 15 * 60_000), validateRequest(updateCarSchema), carController.update);
router.delete("/:id", rateLimiter(60, 15 * 60_000), carController.remove);
// Nearest approved stations with this car's connector. Runs on each "find chargers" tap, so it is capped per IP.
router.get("/:id/nearby-stations", rateLimiter(60, 60_000), validateRequest(nearbyQuerySchema), carController.nearby);

export default router;
