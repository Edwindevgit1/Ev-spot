import { route } from "@/utils/routeHandler";

export const POST = route((d) => d.stationController.resubmit, { auth: true, rateLimit: { name: "station-resubmit", limit: 30, windowMs: 15 * 60_000 } });
