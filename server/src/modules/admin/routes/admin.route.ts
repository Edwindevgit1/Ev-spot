import { Router } from "express";
import { adminController, authMiddleware } from "../../../shared/config/dependencies.js";
import { ROUTES } from "../../../shared/constants/routes.js";
import { rateLimiter } from "../../../shared/middlewares/rateLimit.middleware.js";

const router = Router();

// Admin accounts only. The role is re-checked from the token on every call.
router.use(authMiddleware.authenticate, authMiddleware.authorize("admin"));

router.get(ROUTES.ADMIN.OWNERS, adminController.listOwners);
router.patch(ROUTES.ADMIN.APPROVE_OWNER, rateLimiter(60, 15 * 60_000), adminController.approveOwner);

export default router;
