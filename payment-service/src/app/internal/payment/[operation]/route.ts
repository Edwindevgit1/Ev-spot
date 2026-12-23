import { route } from "../../../../utils/routeHandler";

export const dynamic = "force-dynamic";

/** One operation, for the booking service and the server: see paymentOperations. */
export const POST = route((d) => d.internalPaymentController.run, { internal: true, plans: true });
