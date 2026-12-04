import { Router } from "express";
import { authController, authMiddleware } from "../../../shared/config/dependencies.js";
import { ROUTES } from "../../../shared/constants/routes.js";
import { rateLimiter } from "../../../shared/middlewares/rateLimit.middleware.js";
import { validateRequest } from "../../../shared/middlewares/validate.middleware.js";
import {
  forgotPasswordSchema,
  googleLoginSchema,
  googleSignUpSchema,
  loginSchema,
  registerSchema,
  resendCodeSchema,
  resetPasswordSchema,
  setPasswordSchema,
  changePasswordSchema,
  verifyEmailSchema,
  verifyResetCodeSchema,
} from "../validations/auth.validations.js";

const router = Router();

router.post(ROUTES.AUTH.REGISTER, rateLimiter(10, 60 * 60_000), validateRequest(registerSchema), authController.register);

// Six-digit code from the sign-up email. Per-code attempts are capped in the service; this caps requests per IP too.
router.post(ROUTES.AUTH.VERIFY_EMAIL, rateLimiter(20, 15 * 60_000), validateRequest(verifyEmailSchema), authController.verifyEmail);

// The 30-second cooldown is enforced in the service. This limit stops a flood of requests across many emails.
router.post(ROUTES.AUTH.RESEND_CODE, rateLimiter(10, 15 * 60_000), validateRequest(resendCodeSchema), authController.resendVerificationCode);

router.post(ROUTES.AUTH.LOGIN, rateLimiter(10, 15 * 60_000), validateRequest(loginSchema), authController.login);

// Admin portal sign-in. Stricter limit, and only accounts with the admin role get a session.
router.post(ROUTES.AUTH.ADMIN_LOGIN, rateLimiter(5, 15 * 60_000), validateRequest(loginSchema), authController.adminLogin);

// Google sign-in. The access token is checked with Google, so this limit only stops floods.
router.post(ROUTES.AUTH.GOOGLE, rateLimiter(20, 15 * 60_000), validateRequest(googleLoginSchema), authController.googleLogin);

// Google sign-up. Creates a pending sign-up and emails a code, like email sign-up.
router.post(ROUTES.AUTH.GOOGLE_SIGNUP, rateLimiter(10, 60 * 60_000), validateRequest(googleSignUpSchema), authController.googleSignUp);

// Password reset: request a code, verify it (returns a one-time token), then set the new password.
router.post(ROUTES.AUTH.FORGOT_PASSWORD, rateLimiter(10, 15 * 60_000), validateRequest(forgotPasswordSchema), authController.forgotPassword);
router.post(ROUTES.AUTH.VERIFY_RESET_CODE, rateLimiter(20, 15 * 60_000), validateRequest(verifyResetCodeSchema), authController.verifyResetCode);
router.post(ROUTES.AUTH.RESET_PASSWORD, rateLimiter(10, 15 * 60_000), validateRequest(resetPasswordSchema), authController.resetPassword);

// Signed in: emailed code, then a new password. Covers a first password (Google) and a forgotten current one.
router.post(ROUTES.AUTH.SET_PASSWORD_CODE, authMiddleware.authenticate, rateLimiter(5, 15 * 60_000), authController.requestSetPassword);
router.post(ROUTES.AUTH.SET_PASSWORD, authMiddleware.authenticate, rateLimiter(10, 15 * 60_000), validateRequest(setPasswordSchema), authController.setPassword);

// Guessing the current password is capped per IP.
router.post(ROUTES.AUTH.CHANGE_PASSWORD, authMiddleware.authenticate, rateLimiter(5, 15 * 60_000), validateRequest(changePasswordSchema), authController.changePassword);

router.post(ROUTES.AUTH.REFRESH_TOKEN, authController.refreshToken);

router.post(ROUTES.AUTH.LOGOUT, authController.logout);

router.get(ROUTES.AUTH.GET_ME, authMiddleware.authenticate, authController.getMe);

// Server-side proof that the session is an admin. Re-reads the account, so a demoted admin loses access at once.
router.get(ROUTES.AUTH.ADMIN_ME, authMiddleware.authenticate, authMiddleware.authorize("admin"), authController.getAdminMe);

export default router;
