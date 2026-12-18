import { route } from "@/utils/routeHandler";

/** Super admins only. Turns an admin back into a driver. */
export const PATCH = route((d) => d.adminAccountController.removeAdmin, { auth: "superAdmin", rateLimit: { name: "admin-admins-remove", limit: 60, windowMs: 15 * 60_000 } });
