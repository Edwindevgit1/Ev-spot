import { route } from "@/utils/routeHandler";

export const POST = route((d) => d.walkInController.cancel, { auth: "user", rateLimit: { name: "walk-in-writes", limit: 60, windowMs: 15 * 60_000 } });
