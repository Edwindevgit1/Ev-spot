import { route } from "../../../../utils/routeHandler";

export const dynamic = "force-dynamic";

export const GET = route((d) => d.subscriptionController.adminRevenue, { auth: "admin", plans: true });
