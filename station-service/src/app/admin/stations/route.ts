import { route } from "@/utils/routeHandler";

/** Station profiles awaiting or past review. ?status= filters them. */
export const GET = route((d) => d.stationController.listForReview, { auth: "admin" });
