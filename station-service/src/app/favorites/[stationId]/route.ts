import { route } from "@/utils/routeHandler";

export const PUT = route((d) => d.favoriteController.add, { auth: "user", rateLimit: { name: "favorite-add", limit: 60, windowMs: 15 * 60_000 } });
export const DELETE = route((d) => d.favoriteController.remove, { auth: "user", rateLimit: { name: "favorite-remove", limit: 60, windowMs: 15 * 60_000 } });
