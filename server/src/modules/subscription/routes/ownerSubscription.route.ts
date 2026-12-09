import { Router } from "express";
import { authMiddleware, subscriptionController } from "../../../shared/config/dependencies.js";
import { ROUTES } from "../../../shared/constants/routes.js";
import { rateLimiter } from "../../../shared/middlewares/rateLimit.middleware.js";
import { validateRequest } from "../../../shared/middlewares/validate.middleware.js";
import { acceptCommissionSchema, payFixedSchema, selectPlanSchema, testPaymentSchema, verifyPaymentSchema } from "../validations/subscription.validations.js";

const router = Router();
const R = ROUTES.OWNER_SUBSCRIPTION;

// Station owners only. Everything is scoped to the signed-in owner; no owner id is ever read from the request.
router.use(authMiddleware.authenticate, authMiddleware.authorize("owner"));

const writes = rateLimiter(60, 15 * 60_000);
router.get(R.PLANS, subscriptionController.plans);
router.get(R.CURRENT, subscriptionController.current);
router.get(R.HISTORY, subscriptionController.history);
router.get(R.COMMISSIONS, subscriptionController.commissions);
router.post(R.SELECT, writes, validateRequest(selectPlanSchema), subscriptionController.select);
router.post(R.COMMISSION_ACCEPT, writes, validateRequest(acceptCommissionSchema), subscriptionController.acceptCommission);
router.post(R.FIXED_PAY, writes, validateRequest(payFixedSchema), subscriptionController.payFixed);
router.post(R.CANCEL, writes, subscriptionController.cancel);
router.post(R.PAY_FROM_WALLET, writes, validateRequest(payFixedSchema), subscriptionController.payFromWallet);
router.post(R.RENEW_FROM_WALLET, writes, subscriptionController.renewFromWallet);
router.post(R.RENEW, writes, subscriptionController.renew);
router.post(R.PAYMENT_VERIFY, writes, validateRequest(verifyPaymentSchema), subscriptionController.verifyPayment);
router.post(R.PAYMENT_TEST, writes, validateRequest(testPaymentSchema), subscriptionController.testPayment);

export default router;
