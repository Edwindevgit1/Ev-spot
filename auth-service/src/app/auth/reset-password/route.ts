import { route } from "@/utils/routeHandler";
import { resetPasswordSchema } from "@/validations/auth.validations";

/** Password reset, step 3: save the new password. */
export const POST = route((d) => d.authController.resetPassword, { rateLimit: { name: "reset-password", limit: 10, windowMs: 15 * 60_000 }, schema: resetPasswordSchema });
