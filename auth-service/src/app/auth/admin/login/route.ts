import { route } from "@/utils/routeHandler";
import { loginSchema } from "@/validations/auth.validations";

/** Admin portal sign-in. Stricter limit, and only accounts with the admin role get a session. */
export const POST = route((d) => d.authController.adminLogin, { rateLimit: { name: "admin-login", limit: 5, windowMs: 15 * 60_000 }, schema: loginSchema });
