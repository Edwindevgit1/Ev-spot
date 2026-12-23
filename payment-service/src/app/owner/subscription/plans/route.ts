import { route } from "../../../../utils/routeHandler";

export const dynamic = "force-dynamic";

/** The plans that can be chosen now, and where the owner stands. */
export const GET = route((d) => d.subscriptionController.plans, { auth: "owner", plans: true });
