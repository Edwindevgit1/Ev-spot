import { route } from "@/utils/routeHandler";
import { blockStationSchema } from "@/validations/station.validations";

export const PATCH = route((d) => d.stationController.block, { auth: "admin", rateLimit: { name: "station-block", limit: 60, windowMs: 15 * 60_000 }, schema: blockStationSchema });
