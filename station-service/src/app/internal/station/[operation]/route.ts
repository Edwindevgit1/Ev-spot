import { route } from "@/utils/routeHandler";

/** One operation, for the booking and payment services: see stationOperations. */
export const POST = route((d) => d.internalController.run, { internal: true });
