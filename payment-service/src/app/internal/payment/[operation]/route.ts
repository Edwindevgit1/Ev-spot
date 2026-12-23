import { route } from "../../../../utils/routeHandler";

export const dynamic = "force-dynamic";

/** One operation, for the other services: see paymentOperations. */
export const POST = route((d) => d.internalPaymentController.run, { internal: true, plans: true });
