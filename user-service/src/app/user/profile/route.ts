import { route } from "@/utils/routeHandler";
import { updateProfileSchema } from "@/validations/user.validations";

/** The signed-in person's own account. */
export const GET = route((d) => d.profileController.get, { auth: true });
export const PATCH = route((d) => d.profileController.update, { auth: true, rateLimit: { name: "profile", limit: 20, windowMs: 15 * 60_000 }, schema: updateProfileSchema });
