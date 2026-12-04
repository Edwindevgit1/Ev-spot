import { Router } from "express";
import { authController, authMiddleware } from "../../../shared/config/dependencies.js";
import { ROUTES } from "../../../shared/constants/routes.js";
import { rateLimiter } from "../../../shared/middlewares/rateLimit.middleware.js";
import { validateRequest } from "../../../shared/middlewares/validate.middleware.js";
import { loginSchema, registerSchema } from "../validations/auth.validations.js";

const router = Router();

router.post(ROUTES.AUTH.REGISTER, rateLimiter(10, 60 * 60_000), validateRequest(registerSchema), authController.register);

router.post(ROUTES.AUTH.LOGIN, rateLimiter(10, 15 * 60_000), validateRequest(loginSchema), authController.login);

// Admin portal sign-in. Stricter limit, and only accounts with the admin role get a session.
router.post(ROUTES.AUTH.ADMIN_LOGIN, rateLimiter(5, 15 * 60_000), validateRequest(loginSchema), authController.adminLogin);

router.post(ROUTES.AUTH.REFRESH_TOKEN, authController.refreshToken);

router.post(ROUTES.AUTH.LOGOUT, authController.logout);

router.get(ROUTES.AUTH.GET_ME, authMiddleware.authenticate, authController.getMe);

// Server-side proof that the session is an admin. Re-reads the account, so a demoted admin loses access at once.
router.get(ROUTES.AUTH.ADMIN_ME, authMiddleware.authenticate, authMiddleware.authorize("admin"), authController.getAdminMe);

export default router;
