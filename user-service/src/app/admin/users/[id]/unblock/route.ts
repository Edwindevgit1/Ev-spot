import { route } from "@/utils/routeHandler";

export const PATCH = route((d) => d.adminAccountController.unblockUser, { auth: "admin", rateLimit: { name: "admin-users-unblock", limit: 60, windowMs: 15 * 60_000 } });
