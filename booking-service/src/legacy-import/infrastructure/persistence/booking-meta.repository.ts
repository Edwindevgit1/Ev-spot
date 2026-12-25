import type { IBookingMeta } from "../../domain/booking-meta";

/** Whether the bookings made before this service existed are known to be here. */
export abstract class BookingMetaRepository {
  abstract isReady(): Promise<boolean>;

  /** Changes nothing when it was marked before. */
  abstract markReady(source: IBookingMeta["source"]): Promise<void>;
}
