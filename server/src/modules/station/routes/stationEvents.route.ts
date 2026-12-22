import { Router } from "express";
import { stationEventsController } from "../../../shared/config/dependencies.js";
import { env } from "../../../shared/config/env.js";
import { ROUTES } from "../../../shared/constants/routes.js";
import { internalServiceOnly } from "../../../shared/middlewares/internalService.middleware.js";
import { validateRequest } from "../../../shared/middlewares/validate.middleware.js";
import { stationSyncSchema } from "../validations/stationSync.validations.js";

const router = Router();

// Only on this path: the other /internal routes check the key themselves.
router.post(ROUTES.INTERNAL.STATION_SYNC, internalServiceOnly(env.internalServiceKey), validateRequest(stationSyncSchema), stationEventsController.sync);

export default router;
