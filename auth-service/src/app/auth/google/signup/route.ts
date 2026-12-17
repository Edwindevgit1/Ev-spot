import { route } from "@/utils/routeHandler";
import { googleSignUpSchema } from "@/validations/auth.validations";

/** Google sign-up. Creates a pending sign-up and emails a code, like email sign-up. */
export const POST = route((d) => d.authController.googleSignUp, { rateLimit: { name: "google-signup", limit: 10, windowMs: 60 * 60_000 }, schema: googleSignUpSchema });
