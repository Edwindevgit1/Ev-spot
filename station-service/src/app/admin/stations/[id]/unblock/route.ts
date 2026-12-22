import { route } from "@/utils/routeHandler";

export const PATCH = route((d) => d.stationController.unblock, { auth: "admin", rateLimit: { name: "station-unblock", limit: 60, windowMs: 15 * 60_000 } });
