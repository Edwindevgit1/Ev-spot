import { Router } from "express";
import { authMiddleware, walletController } from "../../../shared/config/dependencies.js";
import { rateLimiter } from "../../../shared/middlewares/rateLimit.middleware.js";
import { validateRequest } from "../../../shared/middlewares/validate.middleware.js";
import { topUpSchema } from "../validations/wallet.validations.js";

const router = Router();

// A station owner's own wallet: the money earned from bookings.
router.use(authMiddleware.authenticate, authMiddleware.authorize("owner"));

router.get("/", walletController.getOwner);
// Test top-up, as for drivers. Only while payments are simulated. Owners need money here to pay for a plan.
router.post("/topup", rateLimiter(20, 15 * 60_000), validateRequest(topUpSchema), walletController.topUp);

export default router;
