import { route } from "@/utils/routeHandler";
import { resendCodeSchema } from "@/validations/auth.validations";

/** The 30-second cooldown is enforced in the service. This limit stops a flood of requests across many emails. */
export const POST = route((d) => d.authController.resendVerificationCode, { rateLimit: { name: "resend-code", limit: 10, windowMs: 15 * 60_000 }, schema: resendCodeSchema });
