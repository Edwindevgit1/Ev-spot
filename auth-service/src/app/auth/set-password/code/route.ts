import { route } from "@/utils/routeHandler";

/** Signed in: email a code. For a first password (Google accounts) and a forgotten current one. */
export const POST = route((d) => d.authController.requestSetPassword, { auth: true, rateLimit: { name: "set-password-code", limit: 5, windowMs: 15 * 60_000 } });
