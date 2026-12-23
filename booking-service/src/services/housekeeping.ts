import { BookingRequest } from "@/modules/booking/models/bookingRequest.model";
import { DELIVERED_KEEP_SECONDS, NotificationOutbox } from "@/modules/notification/notificationOutbox.model";

/** Removes what is only kept for a while: finished booking requests past their time, and notices delivered a day ago. */
export async function purgeExpired(now: Date = new Date()): Promise<void> {
  await BookingRequest.deleteMany({ expiresAt: { $lte: now } });
  await NotificationOutbox.deleteMany({ deliveredAt: { $lte: new Date(now.getTime() - DELIVERED_KEEP_SECONDS * 1000) } });
}
