import { route } from "@/utils/routeHandler";
import { updateStationSchema } from "@/validations/station.validations";

export const PATCH = route((d) => d.stationController.update, { auth: true, rateLimit: { name: "station-update", limit: 60, windowMs: 15 * 60_000 }, schema: updateStationSchema });
export const DELETE = route((d) => d.stationController.remove, { auth: true, rateLimit: { name: "station-delete", limit: 30, windowMs: 15 * 60_000 } });
