import { route } from "@/utils/routeHandler";

/** One station owner with their own details and every station they listed. */
export const GET = route((d) => d.stationController.getOwnerDetail, { auth: "admin" });
