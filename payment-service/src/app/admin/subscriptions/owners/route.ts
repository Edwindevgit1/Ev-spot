import { route } from "../../../../utils/routeHandler";
import { adminOwnersQuerySchema } from "../../../../validations/subscription.validations";

export const dynamic = "force-dynamic";

/** Every owner with their plan. ?status= narrows it. */
export const GET = route((d) => d.subscriptionController.adminOwners, { auth: "admin", schema: adminOwnersQuerySchema, plans: true });
