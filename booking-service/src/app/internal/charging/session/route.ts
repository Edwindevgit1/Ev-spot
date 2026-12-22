import { chargerSessionSchema } from "@/modules/chargingLink/validations/chargingLink.validations";
import { route } from "@/utils/routeHandler";

export const dynamic = "force-dynamic";

/** What is charging on one charger, for the charging service. */
export const GET = route((d) => d.chargingLinkController.session, { internal: true, schema: chargerSessionSchema });
