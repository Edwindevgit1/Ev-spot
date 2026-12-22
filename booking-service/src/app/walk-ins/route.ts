import { requestWalkInSchema } from "@/modules/walkin/validations/walkIn.validations";
import { route } from "@/utils/routeHandler";

export const GET = route((d) => d.walkInController.list, { auth: "user" });
export const POST = route((d) => d.walkInController.request, { auth: "user", rateLimit: { name: "walk-in-writes", limit: 60, windowMs: 15 * 60_000 }, schema: requestWalkInSchema });
