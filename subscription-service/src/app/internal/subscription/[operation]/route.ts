import { route } from "../../../../utils/routeHandler";

export const dynamic = "force-dynamic";

/** One operation, for the payment, booking and station services: see subscriptionOperations. */
export const POST = route((d) => d.internalSubscriptionController.run, { internal: true, plans: true });
