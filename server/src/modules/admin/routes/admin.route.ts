import { Router } from "express";
import { adminActivityController, adminDashboardController, authMiddleware } from "../../../shared/config/dependencies.js";
import { ROUTES } from "../../../shared/constants/routes.js";
import { validateRequest } from "../../../shared/middlewares/validate.middleware.js";
import { ledgerQuerySchema } from "../validations/adminLedger.validations.js";

const router = Router();

// Admin accounts only. The role is re-checked from the token on every call.
router.use(authMiddleware.authenticate, authMiddleware.authorize("admin"));

// The admin dashboard: every figure, series and recent list in one read.
router.get(ROUTES.ADMIN.DASHBOARD, adminDashboardController.overview);
// A driver's cars, bookings and wallet transactions. Read only.
router.get(ROUTES.ADMIN.USER_CARS, adminActivityController.cars);
router.get(ROUTES.ADMIN.USER_BOOKINGS, adminActivityController.bookings);
router.get(ROUTES.ADMIN.USER_TRANSACTIONS, adminActivityController.transactions);

// Super admins only: they decide who is an admin. Each route re-checks the superAdmin flag in the database.
// Every payment on the platform, newest first (read only). Filters by type and direction; pages by cursor.
router.get(ROUTES.ADMIN.PAYMENTS_LEDGER, validateRequest(ledgerQuerySchema), adminActivityController.ledger);

export default router;
