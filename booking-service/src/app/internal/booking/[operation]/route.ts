import { route } from "@/utils/routeHandler";

export const dynamic = "force-dynamic";

/** One read, for the payment service: see reportingOperations. */
export const POST = route((d) => d.reportingController.run, { internal: true });
