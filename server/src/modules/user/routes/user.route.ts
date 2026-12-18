import { Router } from "express";
import { authMiddleware, notificationController } from "../../../shared/config/dependencies.js";
import { ROUTES } from "../../../shared/constants/routes.js";

const router = Router();

// The signed-in user's notifications. The profile is the user service's (user-service/).
router.use(authMiddleware.authenticate);

router.get(ROUTES.USER.NOTIFICATIONS, notificationController.list);
// read-all must be declared before the :id route so "read-all" is not taken for an id.
router.patch(ROUTES.USER.NOTIFICATIONS_READ_ALL, notificationController.markAllRead);
router.patch(ROUTES.USER.NOTIFICATION_READ, notificationController.markRead);

export default router;
