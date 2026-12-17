import { route } from "@/utils/routeHandler";
import { googleLoginSchema } from "@/validations/auth.validations";

/** Google sign-in. The access token is checked with Google, so this limit only stops floods. */
export const POST = route((d) => d.authController.googleLogin, { rateLimit: { name: "google", limit: 20, windowMs: 15 * 60_000 }, schema: googleLoginSchema });
