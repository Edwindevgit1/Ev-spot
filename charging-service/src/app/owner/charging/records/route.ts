import { route } from "@/utils/routeHandler";

export const dynamic = "force-dynamic";

/** The energy records of the signed-in owner's chargers, newest first. */
export const GET = route((d) => d.chargingController.ownerRecords, { auth: "owner" });
