import { route } from "@/utils/routeHandler";
import { registerSchema } from "@/validations/auth.validations";

export const POST = route((d) => d.authController.register, { rateLimit: { name: "signup", limit: 10, windowMs: 60 * 60_000 }, schema: registerSchema });
