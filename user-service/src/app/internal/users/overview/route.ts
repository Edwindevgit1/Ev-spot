import { route } from "@/utils/routeHandler";

/** The account figures the admin dashboard shows. */
export const GET = route((d) => d.internalController.overview, { internal: true });
