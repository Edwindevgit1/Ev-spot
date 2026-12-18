import { route } from "@/utils/routeHandler";

/** Super admins only. */
export const PATCH = route((d) => d.adminAccountController.unblockAdmin, { auth: "superAdmin", rateLimit: { name: "admin-admins-unblock", limit: 60, windowMs: 15 * 60_000 } });
