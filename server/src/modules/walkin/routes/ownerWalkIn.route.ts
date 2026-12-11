import { Router } from "express";
import { authMiddleware, ownerWalkInController, stuckPaymentController } from "../../../shared/config/dependencies.js";
import { rateLimiter } from "../../../shared/middlewares/rateLimit.middleware.js";
import { validateRequest } from "../../../shared/middlewares/validate.middleware.js";
import { correctEnergySchema, previewCorrectionSchema } from "../../payment/stuckPayment.validations.js";
import { acceptWalkInSchema, declineWalkInSchema, finishWalkInSchema, startWalkInSchema } from "../validations/walkIn.validations.js";

const router = Router();

// Station owners handle the walk-ins at their own stations. Every call is checked against the owner's stations.
router.use(authMiddleware.authenticate, authMiddleware.authorize("owner"));

const writes = rateLimiter(120, 15 * 60_000);
router.get("/", ownerWalkInController.list);
router.get("/:id", ownerWalkInController.get);
router.patch("/:id/accept", writes, validateRequest(acceptWalkInSchema), ownerWalkInController.accept);
router.patch("/:id/reject", writes, validateRequest(declineWalkInSchema), ownerWalkInController.reject);
router.patch("/:id/cancel", writes, validateRequest(declineWalkInSchema), ownerWalkInController.cancel);
router.patch("/:id/start", writes, validateRequest(startWalkInSchema), ownerWalkInController.start);
router.get("/:id/energy-correction/preview", validateRequest(previewCorrectionSchema), stuckPaymentController.previewWalkIn);
router.patch("/:id/energy-correction", writes, validateRequest(correctEnergySchema), stuckPaymentController.correctWalkIn);
router.patch("/:id/finish", writes, validateRequest(finishWalkInSchema), ownerWalkInController.finish);

export default router;
