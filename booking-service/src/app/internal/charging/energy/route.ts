import { sessionEnergySchema } from "@/modules/chargingLink/validations/chargingLink.validations";
import { route } from "@/utils/routeHandler";

export const dynamic = "force-dynamic";

/** The energy a charger measured for a session, from the charging service. */
export const POST = route((d) => d.chargingLinkController.energy, { internal: true, schema: sessionEnergySchema });
