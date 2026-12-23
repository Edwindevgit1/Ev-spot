import { BookingMeta } from "@/models/bookingMeta.model";
import { Booking } from "@/modules/booking/models/booking.model";
import { BookingRequest } from "@/modules/booking/models/bookingRequest.model";
import { NotificationOutbox } from "@/modules/notification/notificationOutbox.model";
import { WalkIn } from "@/modules/walkin/models/walkIn.model";

/** Every table of this service, and its indexes. Each collection says its own. */
const collections = [Booking, BookingRequest, WalkIn, NotificationOutbox, BookingMeta];
export const SCHEMA = collections.map((c) => c.schema).join("\n");
/** What must never happen twice rests on these. */
export const UNIQUE_INDEXES = collections.flatMap((c) => (c.spec.uniques ?? []).map((u) => u.name));
