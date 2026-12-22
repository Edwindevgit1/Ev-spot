import { route } from "@/utils/routeHandler";
import { reviewStationSchema } from "@/validations/station.validations";

export const PATCH = route((d) => d.stationController.review, { auth: "admin", rateLimit: { name: "station-review", limit: 60, windowMs: 15 * 60_000 }, schema: reviewStationSchema });
