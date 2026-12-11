import { Router } from "express";
import { authMiddleware, walkInController } from "../../../shared/config/dependencies.js";
import { rateLimiter } from "../../../shared/middlewares/rateLimit.middleware.js";
import { validateRequest } from "../../../shared/middlewares/validate.middleware.js";
import { payEnergySchema } from "../../payment/stuckPayment.validations.js";
import { requestWalkInSchema } from "../validations/walkIn.validations.js";

const router = Router();

// Drivers only: asking for a charger here, and their own walk-ins.
router.use(authMiddleware.authenticate, authMiddleware.authorize("user"));

const writes = rateLimiter(60, 15 * 60_000);
router.get("/", walkInController.list);
router.post("/", writes, validateRequest(requestWalkInSchema), walkInController.request);
router.post("/:id/cancel", writes, walkInController.cancel);
router.post("/:id/pay", writes, validateRequest(payEnergySchema), walkInController.pay);

export default router;
