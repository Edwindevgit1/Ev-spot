import { Router } from "express";
import { subscriptionController } from "../../../shared/config/dependencies.js";
import { ROUTES } from "../../../shared/constants/routes.js";
import { rateLimiter } from "../../../shared/middlewares/rateLimit.middleware.js";

const router = Router();

// No session here: the gateway calls this. The signature over the raw body is the only credential.
router.post(ROUTES.WEBHOOKS.PAYMENTS, rateLimiter(300, 60_000), subscriptionController.webhook);

export default router;
