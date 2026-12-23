import { route } from "@/utils/routeHandler";
import { updateCarSchema } from "@/validations/car.validations";

export const PATCH = route((d) => d.carController.update, { auth: "user", rateLimit: { name: "car-update", limit: 60, windowMs: 15 * 60_000 }, schema: updateCarSchema });
export const DELETE = route((d) => d.carController.remove, { auth: "user", rateLimit: { name: "car-remove", limit: 60, windowMs: 15 * 60_000 } });
