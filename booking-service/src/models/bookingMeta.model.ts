import { Collection, type IRecord } from "@/shared/db/documents";

/** One record says the bookings made before this service existed are known to be here (imported, or there were none). */
export const READY_ID = "ready";

export interface IBookingMeta extends Omit<IRecord, "_id"> {
  _id: string;
  source: "import" | "fresh";
  at: Date;
}

export const BookingMeta = new Collection<IBookingMeta & IRecord>({ table: "booking_meta", ids: [], dates: ["at"] });
