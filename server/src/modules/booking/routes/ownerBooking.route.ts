import { Router } from "express";
import { authMiddleware, ownerBookingController } from "../../../shared/config/dependencies.js";
import { rateLimiter } from "../../../shared/middlewares/rateLimit.middleware.js";
import { validateRequest } from "../../../shared/middlewares/validate.middleware.js";
import { cancellationDecisionSchema, completeBookingSchema, rejectBookingSchema, reportIssueSchema } from "../validations/ownerBooking.validations.js";

const router = Router();

// Station owners manage the bookings at their own stations. Every call is also checked against the owner's stations.
router.use(authMiddleware.authenticate, authMiddleware.authorize("owner"));

const writes = rateLimiter(120, 15 * 60_000);
router.get("/", ownerBookingController.list);
router.get("/:id", ownerBookingController.get);
router.patch("/:id/confirm", writes, ownerBookingController.confirm);
// Cancelling a confirmed booking needs a reason, like rejecting a pending one.
router.patch("/:id/cancel", writes, validateRequest(rejectBookingSchema), ownerBookingController.cancel);
router.patch("/:id/reject", writes, validateRequest(rejectBookingSchema), ownerBookingController.reject);
router.patch("/:id/start", writes, ownerBookingController.start);
router.patch("/:id/complete", writes, validateRequest(completeBookingSchema), ownerBookingController.complete);
router.patch("/:id/cancellation/approve", writes, validateRequest(cancellationDecisionSchema), ownerBookingController.approveCancellation);
router.patch("/:id/cancellation/reject", writes, validateRequest(cancellationDecisionSchema), ownerBookingController.rejectCancellation);
router.post("/:id/issues", writes, validateRequest(reportIssueSchema), ownerBookingController.reportIssue);

export default router;
