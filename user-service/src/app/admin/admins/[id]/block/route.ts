import { route } from "@/utils/routeHandler";

/** Super admins only. */
export const PATCH = route((d) => d.adminAccountController.blockAdmin, { auth: "superAdmin", rateLimit: { name: "admin-admins-block", limit: 60, windowMs: 15 * 60_000 } });
