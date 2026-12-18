import { route } from "@/utils/routeHandler";

export const PATCH = route((d) => d.adminAccountController.approveOwner, { auth: "admin", rateLimit: { name: "admin-owners-approve", limit: 60, windowMs: 15 * 60_000 } });
