import { route } from "../../../../utils/routeHandler";

export const dynamic = "force-dynamic";

export const GET = route((d) => d.paymentController.adminRevenue, { auth: "admin", plans: true });
