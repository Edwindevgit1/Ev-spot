import { Router } from "express";
import { authMiddleware, walletController } from "../../../shared/config/dependencies.js";
import { rateLimiter } from "../../../shared/middlewares/rateLimit.middleware.js";
import { validateRequest } from "../../../shared/middlewares/validate.middleware.js";
import { topUpSchema } from "../validations/wallet.validations.js";

const router = Router();

// A driver's own wallet only.
router.use(authMiddleware.authenticate, authMiddleware.authorize("user"));

router.get("/", walletController.get);
router.post("/topup", rateLimiter(20, 15 * 60_000), validateRequest(topUpSchema), walletController.topUp);

export default router;
