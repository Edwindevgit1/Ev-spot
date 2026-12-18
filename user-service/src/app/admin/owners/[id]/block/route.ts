import { route } from "@/utils/routeHandler";

export const PATCH = route((d) => d.adminAccountController.blockOwner, { auth: "admin", rateLimit: { name: "admin-owners-block", limit: 60, windowMs: 15 * 60_000 } });
