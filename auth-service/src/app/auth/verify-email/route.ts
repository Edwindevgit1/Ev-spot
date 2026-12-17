import { route } from "@/utils/routeHandler";
import { verifyEmailSchema } from "@/validations/auth.validations";

/** Six-digit code from the sign-up email. Wrong guesses per code are capped in the service; this caps requests per address too. */
export const POST = route((d) => d.authController.verifyEmail, { rateLimit: { name: "verify-email", limit: 20, windowMs: 15 * 60_000 }, schema: verifyEmailSchema });
