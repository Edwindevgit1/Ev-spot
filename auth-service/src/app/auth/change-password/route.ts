import { route } from "@/utils/routeHandler";
import { changePasswordSchema } from "@/validations/auth.validations";

/** Guessing the current password is capped per address. */
export const POST = route((d) => d.authController.changePassword, { auth: true, rateLimit: { name: "change-password", limit: 5, windowMs: 15 * 60_000 }, schema: changePasswordSchema });
