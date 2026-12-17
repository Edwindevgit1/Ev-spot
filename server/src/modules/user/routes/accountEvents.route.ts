import { Router } from "express";
import { accountEventsController } from "../../../shared/config/dependencies.js";
import { env } from "../../../shared/config/env.js";
import { ROUTES } from "../../../shared/constants/routes.js";
import { internalServiceOnly } from "../../../shared/middlewares/internalService.middleware.js";
import { validateRequest } from "../../../shared/middlewares/validate.middleware.js";
import { accountCreatedSchema } from "../validations/user.validations.js";

const router = Router();

router.use(internalServiceOnly(env.internalServiceKey));
router.post(ROUTES.INTERNAL.ACCOUNT_CREATED, validateRequest(accountCreatedSchema), accountEventsController.created);

export default router;
