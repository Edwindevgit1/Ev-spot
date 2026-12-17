import { route } from "@/utils/routeHandler";
import { forgotPasswordSchema } from "@/validations/auth.validations";

/** Password reset, step 1: request a code. */
export const POST = route((d) => d.authController.forgotPassword, { rateLimit: { name: "forgot-password", limit: 10, windowMs: 15 * 60_000 }, schema: forgotPasswordSchema });
