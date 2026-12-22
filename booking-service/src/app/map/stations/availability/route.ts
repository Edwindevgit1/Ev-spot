import { availabilityQuerySchema } from "@/modules/availability/validations/availability.validations";
import { route } from "@/utils/routeHandler";

export const GET = route((d) => d.chargerAvailabilityController.get, { auth: "user", rateLimit: { name: "availability", limit: 120, windowMs: 60_000 }, schema: availabilityQuerySchema });
