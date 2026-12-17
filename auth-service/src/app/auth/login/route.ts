import { route } from "@/utils/routeHandler";
import { loginSchema } from "@/validations/auth.validations";

export const POST = route((d) => d.authController.login, { rateLimit: { name: "login", limit: 10, windowMs: 15 * 60_000 }, schema: loginSchema });
