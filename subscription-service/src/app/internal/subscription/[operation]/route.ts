import { route } from "../../../../utils/routeHandler";

export const dynamic = "force-dynamic";

/** One operation, for the payment service, the booking service and the server: see subscriptionOperations. */
export const POST = route((d) => d.internalSubscriptionController.run, { internal: true, plans: true });
