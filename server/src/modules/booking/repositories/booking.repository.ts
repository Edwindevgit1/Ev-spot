import mongoose, { type Types } from "mongoose";
import { Booking, type BookingStatus, type IBooking } from "../models/booking.model.js";

const CUSTOMER_FIELDS = "name email phone";

export class BookingRepository {
  async listByUser(userId: string): Promise<IBooking[]> {
    return await Booking.find({ userId }).sort({ startsAt: -1 }).limit(200);
  }

  async findOwned(userId: string, bookingId: string): Promise<IBooking | null> {
    if (!mongoose.isValidObjectId(bookingId)) return null;
    return await Booking.findOne({ _id: bookingId, userId });
  }

  /** Start times of the bookings holding a charger slot between two moments. */
  async takenStarts(stationId: string, chargerIndex: number, from: Date, to: Date): Promise<Date[]> {
    const rows = await Booking.find({ stationId, chargerIndex, holdsSlot: true, startsAt: { $gte: from, $lt: to } }, { startsAt: 1 });
    return rows.map((r) => r.startsAt);
  }

  async create(data: Partial<IBooking>): Promise<IBooking> {
    return await Booking.create(data);
  }

  /**
   * Moves a booking to a new state only if it is still in one of the expected states. Returns null when it is not,
   * so two people acting at once cannot both win. Cancelling or rejecting should also clear `holdsSlot`.
   */
  async transition(bookingId: Types.ObjectId | string, from: BookingStatus[], set: Record<string, unknown>): Promise<IBooking | null> {
    return await Booking.findOneAndUpdate({ _id: bookingId, status: { $in: from } }, { $set: set }, { returnDocument: "after" });
  }

  /** True when another session is in progress on this charger. */
  async hasOngoingOnCharger(stationId: Types.ObjectId | string, chargerIndex: number, exceptBookingId: Types.ObjectId | string): Promise<boolean> {
    return !!(await Booking.exists({ stationId, chargerIndex, status: "ongoing", _id: { $ne: exceptBookingId } }));
  }

  async setRefundTransaction(bookingId: Types.ObjectId | string, transactionId: string): Promise<void> {
    await Booking.updateOne({ _id: bookingId }, { $set: { refundTransactionId: transactionId } });
  }

  /** Records a driver's request to cancel a confirmed booking. Null when it is not confirmed or a request is already open or decided. */
  async requestCancellation(bookingId: Types.ObjectId | string, reason: string): Promise<IBooking | null> {
    return await Booking.findOneAndUpdate(
      { _id: bookingId, status: "confirmed", "cancellationRequest.requestedAt": { $exists: false } },
      { $set: { "cancellationRequest.reason": reason, "cancellationRequest.requestedAt": new Date() } },
      { returnDocument: "after" },
    );
  }

  /** Cancellation requests nobody answered before the slot began. */
  async findStaleCancellationRequests(now: Date): Promise<IBooking[]> {
    return await Booking.find({
      status: "confirmed",
      startsAt: { $lte: now },
      "cancellationRequest.requestedAt": { $exists: true },
      "cancellationRequest.decision": { $exists: false },
    }).limit(200);
  }

  /** Pending bookings whose slot has already begun without an answer. */
  async findStalePending(now: Date): Promise<IBooking[]> {
    return await Booking.find({ status: "pending", startsAt: { $lte: now } }).limit(200);
  }

  /** Bookings at these stations, newest first, with the customer filled in. */
  async listForStations(stationIds: Types.ObjectId[]): Promise<IBooking[]> {
    return await Booking.find({ stationId: { $in: stationIds } })
      .sort({ createdAt: -1 })
      .limit(500)
      .populate("userId", CUSTOMER_FIELDS);
  }

  async findForStations(bookingId: string, stationIds: Types.ObjectId[]): Promise<IBooking | null> {
    if (!mongoose.isValidObjectId(bookingId)) return null;
    return await Booking.findOne({ _id: bookingId, stationId: { $in: stationIds } }).populate("userId", CUSTOMER_FIELDS);
  }

  /** Adds an issue note to a booking that is in one of the given states. */
  async addIssue(bookingId: Types.ObjectId | string, from: BookingStatus[], issue: IBooking["issues"][number]): Promise<IBooking | null> {
    return await Booking.findOneAndUpdate({ _id: bookingId, status: { $in: from } }, { $push: { issues: issue } }, { returnDocument: "after" }).populate("userId", CUSTOMER_FIELDS);
  }
}
