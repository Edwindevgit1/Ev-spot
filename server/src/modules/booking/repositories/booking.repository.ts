import { Booking, type IBooking } from "../models/booking.model.js";

/** Reads of this server's copy of bookings. The booking service (booking-service/) makes and changes them. */
export class BookingRepository {
  /** A driver's bookings, newest slot first, for the admin's view of their activity. */
  async listByUser(userId: string): Promise<IBooking[]> {
    return await Booking.find({ userId }).sort({ startsAt: -1 }).limit(200);
  }
}
