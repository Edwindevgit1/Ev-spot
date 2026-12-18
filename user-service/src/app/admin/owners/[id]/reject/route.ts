import { route } from "@/utils/routeHandler";

export const PATCH = route((d) => d.adminAccountController.rejectOwner, { auth: "admin", rateLimit: { name: "admin-owners-reject", limit: 60, windowMs: 15 * 60_000 } });
