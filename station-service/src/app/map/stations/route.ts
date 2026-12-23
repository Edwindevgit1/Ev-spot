import { route } from "@/utils/routeHandler";

/** Approved stations in ?bbox. Signed-in only, like the rest of the map. */
export const GET = route((d) => d.mapController.stations, { auth: true, rateLimit: { name: "map-stations", limit: 120, windowMs: 60_000 } });
