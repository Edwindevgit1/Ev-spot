import { route } from "@/utils/routeHandler";

/** Super admins only. Turns a driver into an admin. */
export const PATCH = route((d) => d.adminAccountController.makeAdmin, { auth: "superAdmin", rateLimit: { name: "admin-users-make-admin", limit: 60, windowMs: 15 * 60_000 } });
