import { Router } from "express";
import {
  adminActivityController,
  adminController,
  adminDashboardController,
  authMiddleware,
  stationController,
  stuckPaymentController,
  subscriptionController,
} from "../../../shared/config/dependencies.js";
import { ROUTES } from "../../../shared/constants/routes.js";
import { rateLimiter } from "../../../shared/middlewares/rateLimit.middleware.js";
import { validateRequest } from "../../../shared/middlewares/validate.middleware.js";
import { writeOffSchema } from "../../payment/stuckPayment.validations.js";
import { ledgerQuerySchema } from "../validations/adminLedger.validations.js";
import { adminOwnersQuerySchema, setEnabledSchema, updatePlanSchema } from "../../subscription/validations/subscription.validations.js";
import { blockStationSchema, listReviewQuerySchema, reviewStationSchema } from "../../station/validations/station.validations.js";

const router = Router();

// Admin accounts only. The role is re-checked from the token on every call.
router.use(authMiddleware.authenticate, authMiddleware.authorize("admin"));

// The admin dashboard: every figure, series and recent list in one read.
router.get(ROUTES.ADMIN.DASHBOARD, adminDashboardController.overview);
router.get(ROUTES.ADMIN.OWNERS, adminController.listOwners);
router.get(ROUTES.ADMIN.USERS, adminController.listUsers);
router.get(ROUTES.ADMIN.USER, adminController.getUser);
// A driver's cars, bookings and wallet transactions. Read only.
router.get(ROUTES.ADMIN.USER_CARS, adminActivityController.cars);
router.get(ROUTES.ADMIN.USER_BOOKINGS, adminActivityController.bookings);
router.get(ROUTES.ADMIN.USER_TRANSACTIONS, adminActivityController.transactions);
router.patch(ROUTES.ADMIN.BLOCK_USER, rateLimiter(60, 15 * 60_000), adminController.blockUser);
router.patch(ROUTES.ADMIN.UNBLOCK_USER, rateLimiter(60, 15 * 60_000), adminController.unblockUser);

// Super admins only: they decide who is an admin. Each route re-checks the superAdmin flag in the database.
router.patch(ROUTES.ADMIN.MAKE_ADMIN, authMiddleware.authorizeSuperAdmin, rateLimiter(60, 15 * 60_000), adminController.makeAdmin);
router.patch(ROUTES.ADMIN.REMOVE_ADMIN, authMiddleware.authorizeSuperAdmin, rateLimiter(60, 15 * 60_000), adminController.removeAdmin);
router.patch(ROUTES.ADMIN.BLOCK_ADMIN, authMiddleware.authorizeSuperAdmin, rateLimiter(60, 15 * 60_000), adminController.blockAdmin);
router.patch(ROUTES.ADMIN.UNBLOCK_ADMIN, authMiddleware.authorizeSuperAdmin, rateLimiter(60, 15 * 60_000), adminController.unblockAdmin);
// Closes an unpaid energy payment without charging the driver (reason of at least 10 characters). Any admin.
router.patch(ROUTES.ADMIN.BOOKING_WRITE_OFF, rateLimiter(60, 15 * 60_000), validateRequest(writeOffSchema), stuckPaymentController.writeOffBooking);
router.patch(ROUTES.ADMIN.WALK_IN_WRITE_OFF, rateLimiter(60, 15 * 60_000), validateRequest(writeOffSchema), stuckPaymentController.writeOffWalkIn);
// The sessions still waiting for their energy payment (read only), for the stuck-payment view.
router.get(ROUTES.ADMIN.PAYMENTS_ATTENTION, stuckPaymentController.attention);
// Every payment on the platform, newest first (read only). Filters by type and direction; pages by cursor.
router.get(ROUTES.ADMIN.PAYMENTS_LEDGER, validateRequest(ledgerQuerySchema), adminActivityController.ledger);
router.get(ROUTES.ADMIN.OWNER, stationController.getOwnerDetail);
router.get(ROUTES.ADMIN.OWNER_SUBSCRIPTION, subscriptionController.adminOwnerStanding);
router.patch(ROUTES.ADMIN.APPROVE_OWNER, rateLimiter(60, 15 * 60_000), adminController.approveOwner);
router.patch(ROUTES.ADMIN.REJECT_OWNER, rateLimiter(60, 15 * 60_000), adminController.rejectOwner);
router.patch(ROUTES.ADMIN.BLOCK_OWNER, rateLimiter(60, 15 * 60_000), adminController.blockOwner);
router.patch(ROUTES.ADMIN.UNBLOCK_OWNER, rateLimiter(60, 15 * 60_000), adminController.unblockOwner);

router.get(ROUTES.ADMIN.STATIONS, validateRequest(listReviewQuerySchema), stationController.listForReview);
router.get(ROUTES.ADMIN.STATION, stationController.getForReview);
router.patch(ROUTES.ADMIN.BLOCK_STATION, rateLimiter(60, 15 * 60_000), validateRequest(blockStationSchema), stationController.block);
router.patch(ROUTES.ADMIN.UNBLOCK_STATION, rateLimiter(60, 15 * 60_000), stationController.unblock);
router.patch(ROUTES.ADMIN.REVIEW_STATION, rateLimiter(60, 15 * 60_000), validateRequest(reviewStationSchema), stationController.review);

// Subscription plans and the money they bring in. Any admin can read; changing a price is rate limited and validated.
router.get(ROUTES.ADMIN.SUBSCRIPTION_PLANS, subscriptionController.adminPlans);
router.put(ROUTES.ADMIN.SUBSCRIPTION_PLAN, rateLimiter(60, 15 * 60_000), validateRequest(updatePlanSchema), subscriptionController.updatePlan);
router.patch(ROUTES.ADMIN.SUBSCRIPTION_PLAN_ENABLED, rateLimiter(60, 15 * 60_000), validateRequest(setEnabledSchema), subscriptionController.setEnabled);
router.get(ROUTES.ADMIN.SUBSCRIPTION_OWNERS, validateRequest(adminOwnersQuerySchema), subscriptionController.adminOwners);
router.get(ROUTES.ADMIN.SUBSCRIPTION_SUMMARY, subscriptionController.adminSummary);
router.get(ROUTES.ADMIN.SUBSCRIPTION_REVENUE, subscriptionController.adminRevenue);
router.get(ROUTES.ADMIN.SUBSCRIPTION_PAYMENTS, subscriptionController.adminPayments);
router.get(ROUTES.ADMIN.SUBSCRIPTION_COMMISSIONS, subscriptionController.adminCommissions);

export default router;
