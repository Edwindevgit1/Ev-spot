import { route } from "@/utils/routeHandler";

export const GET = route((d) => d.ownerBookingController.list, { auth: "owner" });
