import { stopSchema } from "@/validations/charging.validations";
import { route } from "@/utils/routeHandler";

export const dynamic = "force-dynamic";

export const POST = route((d) => d.chargerController.stop, { charger: true, rateLimit: { name: "charger", limit: 1200, windowMs: 60_000 }, schema: stopSchema });
