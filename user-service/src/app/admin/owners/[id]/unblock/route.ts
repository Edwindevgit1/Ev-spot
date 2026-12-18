import { route } from "@/utils/routeHandler";

export const PATCH = route((d) => d.adminAccountController.unblockOwner, { auth: "admin", rateLimit: { name: "admin-owners-unblock", limit: 60, windowMs: 15 * 60_000 } });
