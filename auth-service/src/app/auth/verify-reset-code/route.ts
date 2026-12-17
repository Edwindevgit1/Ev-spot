import { route } from "@/utils/routeHandler";
import { verifyResetCodeSchema } from "@/validations/auth.validations";

/** Password reset, step 2: check the code. Returns a one-time token. */
export const POST = route((d) => d.authController.verifyResetCode, { rateLimit: { name: "verify-reset-code", limit: 20, windowMs: 15 * 60_000 }, schema: verifyResetCodeSchema });
