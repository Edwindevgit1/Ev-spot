import { route } from "@/utils/routeHandler";

export const GET = route((d) => d.stuckPaymentController.attention, { auth: "admin" });
