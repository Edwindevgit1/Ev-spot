import type { Request } from "express";
import type { ChargerIdentity } from "../../chargers/domain/charger";

/** `charger` is set by ChargerGuard. */
export type RequestWithCharger = Request & { charger?: ChargerIdentity };
