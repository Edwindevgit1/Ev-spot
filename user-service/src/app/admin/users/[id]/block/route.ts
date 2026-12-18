import { route } from "@/utils/routeHandler";

/** Drivers and owners. Admin accounts use /admin/admins. */
export const PATCH = route((d) => d.adminAccountController.blockUser, { auth: "admin", rateLimit: { name: "admin-users-block", limit: 60, windowMs: 15 * 60_000 } });
