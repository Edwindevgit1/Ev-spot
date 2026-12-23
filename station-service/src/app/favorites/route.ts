import { route } from "@/utils/routeHandler";

/** The signed-in driver's saved stations. */
export const GET = route((d) => d.favoriteController.list, { auth: "user" });
