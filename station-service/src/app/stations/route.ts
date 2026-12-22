import { route } from "@/utils/routeHandler";
import { createStationSchema } from "@/validations/station.validations";

/** The signed-in owner's own stations only. */
export const GET = route((d) => d.stationController.listMine, { auth: true });
export const POST = route((d) => d.stationController.create, { auth: true, rateLimit: { name: "station-create", limit: 30, windowMs: 15 * 60_000 }, schema: createStationSchema });
