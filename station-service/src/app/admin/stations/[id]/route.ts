import { route } from "@/utils/routeHandler";

/** One station for the review detail page. */
export const GET = route((d) => d.stationController.getForReview, { auth: "admin" });
