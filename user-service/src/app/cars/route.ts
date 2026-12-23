import { route } from "@/utils/routeHandler";
import { createCarSchema } from "@/validations/car.validations";

/** The signed-in driver's cars. Station owners and admins do not have cars. */
export const GET = route((d) => d.carController.list, { auth: "user" });
export const POST = route((d) => d.carController.add, { auth: "user", rateLimit: { name: "car-add", limit: 30, windowMs: 15 * 60_000 }, schema: createCarSchema });
