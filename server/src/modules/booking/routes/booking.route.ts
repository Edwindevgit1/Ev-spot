import { Router } from "express";
import { authMiddleware, bookingController } from "../../../shared/config/dependencies.js";
import { rateLimiter } from "../../../shared/middlewares/rateLimit.middleware.js";
import { validateRequest } from "../../../shared/middlewares/validate.middleware.js";
import { payEnergySchema } from "../../payment/stuckPayment.validations.js";
import { cancelBookingSchema, createBookingSchema, quoteQuerySchema, slotsQuerySchema, takenQuerySchema, closeRequestSchema } from "../validations/booking.validations.js";

const router = Router();

// A driver's own bookings only. Station owners and admins do not book.
router.use(authMiddleware.authenticate, authMiddleware.authorize("user"));

router.get("/", bookingController.list);
router.get("/quote", validateRequest(quoteQuerySchema), bookingController.quote);
router.get("/taken", validateRequest(takenQuerySchema), bookingController.taken);
// One day's bookable slots per compatible charger. Used by the charging assistant (agent-service).
router.get("/slots", rateLimiter(120, 60_000), validateRequest(slotsQuerySchema), bookingController.slots);
router.post("/", rateLimiter(30, 15 * 60_000), validateRequest(createBookingSchema), bookingController.create);
router.post("/requests/:clientRequestId/close", rateLimiter(30, 15 * 60_000), validateRequest(closeRequestSchema), bookingController.closeRequest);
// The driver pays for the energy used, from their wallet. The session is completed once they have.
router.patch("/:id/pay", rateLimiter(30, 15 * 60_000), validateRequest(payEnergySchema), bookingController.pay);
router.patch("/:id/cancel", rateLimiter(30, 15 * 60_000), validateRequest(cancelBookingSchema), bookingController.cancel);

export default router;
