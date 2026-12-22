import { sessionParamsSchema } from "@/validations/charging.validations";
import { route } from "@/utils/routeHandler";

export const dynamic = "force-dynamic";

/** Live progress of one booking or walk-in, for its driver and the station's owner. */
export const GET = route((d) => d.chargingController.session, { auth: true, rateLimit: { name: "progress", limit: 600, windowMs: 60_000 }, schema: sessionParamsSchema });
