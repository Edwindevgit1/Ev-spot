import { route } from "@/utils/routeHandler";
import { setPasswordSchema } from "@/validations/auth.validations";

/** Signed in: the emailed code, and the new password. */
export const POST = route((d) => d.authController.setPassword, { auth: true, rateLimit: { name: "set-password", limit: 10, windowMs: 15 * 60_000 }, schema: setPasswordSchema });
