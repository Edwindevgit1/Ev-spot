import express, { Router } from "express";
import { bookingLinkController } from "../../../shared/config/dependencies.js";
import { env } from "../../../shared/config/env.js";
import { ROUTES } from "../../../shared/constants/routes.js";
import { internalServiceOnly } from "../../../shared/middlewares/internalService.middleware.js";

const router = Router();
const service = internalServiceOnly(env.internalServiceKey);

router.post(ROUTES.INTERNAL.CORE, service, bookingLinkController.run);
router.post(ROUTES.INTERNAL.SESSION_SYNC, service, bookingLinkController.copy);

/** A booking with its history is larger than anything a browser sends. Only for a caller that has the service key. */
export const sessionCopyBody = [service, express.json({ limit: "1mb" })];

export default router;
