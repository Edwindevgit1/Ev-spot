import { Router } from "express";
import { authMiddleware, notificationController, userController } from "../../../shared/config/dependencies.js";
import { ROUTES } from "../../../shared/constants/routes.js";
import { rateLimiter } from "../../../shared/middlewares/rateLimit.middleware.js";
import { validateRequest } from "../../../shared/middlewares/validate.middleware.js";
import { updateProfileSchema } from "../validations/user.validations.js";

const router = Router();

// Everything here is the signed-in user's own data.
router.use(authMiddleware.authenticate);

router.get(ROUTES.USER.PROFILE, userController.getProfile);
router.patch(ROUTES.USER.PROFILE, rateLimiter(20, 15 * 60_000), validateRequest(updateProfileSchema), userController.updateProfile);

router.get(ROUTES.USER.NOTIFICATIONS, notificationController.list);
// read-all must be declared before the :id route so "read-all" is not taken for an id.
router.patch(ROUTES.USER.NOTIFICATIONS_READ_ALL, notificationController.markAllRead);
router.patch(ROUTES.USER.NOTIFICATION_READ, notificationController.markRead);

export default router;
