import { route } from "../../../../../utils/routeHandler";

export const dynamic = "force-dynamic";

/** One owner's plan and whether they can operate now, for the station review page. */
export const GET = route((d) => d.subscriptionController.adminOwnerStanding, { auth: "admin", plans: true });
