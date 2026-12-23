import { route } from "../../../utils/routeHandler";

export const dynamic = "force-dynamic";

/** Every figure, series and recent list of the admin dashboard, in one read. */
export const GET = route((d) => d.adminDashboardController.overview, { auth: "admin", plans: true });
