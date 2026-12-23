import { route } from "@/utils/routeHandler";

/** The nearest stations with this car's connector. Runs on each "find chargers" tap, so it is capped. */
export const GET = route((d) => d.mapController.nearby, { auth: "user", rateLimit: { name: "car-nearby", limit: 60, windowMs: 60_000 } });
