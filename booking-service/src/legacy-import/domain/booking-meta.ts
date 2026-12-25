import type { IRecord } from "../../utils/types/record.type";

/** One record says the bookings made before this service existed are known to be here (imported, or there were none). */
export const READY_ID = "ready";

export interface IBookingMeta extends IRecord<string> {
  source: "import" | "fresh";
  at: Date;
}
