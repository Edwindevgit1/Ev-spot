import { route } from "@/utils/routeHandler";

/** Directions between two points. */
export const GET = route((d) => d.mapController.route, { auth: true, rateLimit: { name: "map-route", limit: 60, windowMs: 60_000 } });
