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

  /** Start times of the slots this driver already holds (any station or charger) between two moments. */
  async heldStartsForUser(userId: string, from: Date, to: Date): Promise<Date[]> {
    const rows = await Booking.find({ userId, holdsSlot: true, startsAt: { $gte: from, $lt: to } }, { startsAt: 1 });
    return rows.map((r) => r.startsAt);
  }

  /**
   * Bookings that tie up a charger at these stations at this moment: a session in progress, or a confirmed booking whose
   * slot is running now (its driver may be on the way). A pending booking whose slot has started is left out: the owner
   * can no longer confirm it (SLOT_ENDED), and it is rejected and refunded the next time bookings are read. Read-only.
   */
  async activeAtStations(stationIds: Types.ObjectId[], now: Date): Promise<Pick<IBooking, "stationId" | "chargerIndex" | "status">[]> {
    if (stationIds.length === 0) return [];
    return await Booking.find(
      {
        stationId: { $in: stationIds },
        chargerIndex: { $exists: true },
        $or: [{ status: "ongoing" }, { status: "confirmed", holdsSlot: true, startsAt: { $lte: now }, endsAt: { $gt: now } }],
      },
      { stationId: 1, chargerIndex: 1, status: 1 },
    ).lean();
  }

  /** The driver's booking made with this idempotency key, if any. Scoped by driver: a key is never shared across drivers. */
  async findByClientRequestId(userId: string, clientRequestId: string): Promise<IBooking | null> {
    return await Booking.findOne({ userId, clientRequestId });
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

  /**
   * Cancels a booking whose fee was given back (a stale worker saved it after a newer one refused the request), in one
   * atomic update: slot freed, marked refunded (so no later reject or expiry refunds it again), and the request key and
   * hash removed (so the key can be used for a fresh attempt and a replay can never return this booking).
   */
  async voidUnfunded(bookingId: Types.ObjectId | string, now: Date): Promise<boolean> {
    const res = await Booking.updateOne(
      { _id: bookingId, status: { $in: ["pending", "confirmed"] } },
      {
        $set: { status: "cancelled", holdsSlot: false, statusNote: "This request was not completed. Nothing was charged.", cancelledAt: now, refundedPaise: 3000, paymentStatus: "refunded" },
        $unset: { clientRequestId: "", requestHash: "" },
      },
    );
    return res.modifiedCount === 1;
  }

  /**
   * One batch of live keyed bookings (still holding a slot, not started), in id order after `afterId`. The sweep checks each
   * against its wallet entry. Past-slot pending bookings are left to expiry, which already treats orphans safely.
   */
  async findLiveKeyed(afterId: Types.ObjectId | null, limit: number): Promise<IBooking[]> {
    return await Booking.find({ ...(afterId ? { _id: { $gt: afterId } } : {}), holdsSlot: true, status: { $in: ["pending", "confirmed"] }, clientRequestId: { $type: "string" } })
      .sort({ _id: 1 })
      .limit(limit);
  }

  /**
   * Takes the next refund that is due, for this worker: the one whose retry time is earliest, and pushes that time out by the
   * lease in the same atomic update, so concurrent workers get different ones and a worker that dies mid-way only delays that
   * refund by the lease. `exclude` lists the ones this pass already tried. Null when none is due. The caller finishes it (completeRefund) or defers it with a backoff.
   */
  async claimPendingRefund(now: Date, leaseMs: number, exclude: (Types.ObjectId | string)[] = []): Promise<IBooking | null> {
    return await Booking.findOneAndUpdate(
      {
        "refundObligation.state": "pending",
        // A refund recorded before retry times existed has none (missing or null): it is due at once.
        $or: [{ "refundObligation.nextAttemptAt": { $lte: now } }, { "refundObligation.nextAttemptAt": null }],
        ...(exclude.length ? { _id: { $nin: exclude } } : {}),
      },
      // The token is what this worker's later writes are checked against: a worker that was slow past its lease holds an old one.
      { $set: { "refundObligation.nextAttemptAt": new Date(now.getTime() + leaseMs), "refundObligation.claimToken": new mongoose.Types.ObjectId().toString() } },
      { sort: { "refundObligation.nextAttemptAt": 1, _id: 1 }, returnDocument: "after" },
    );
  }

  /** A refund attempt failed: count it and try again after `delayMs`. It stays pending. */
  async deferRefund(bookingId: Types.ObjectId | string, claimToken: string | undefined, now: Date, delayMs: number): Promise<void> {
    await Booking.updateOne(
      { _id: bookingId, "refundObligation.state": "pending", ...(claimToken ? { "refundObligation.claimToken": claimToken } : {}) },
      { $inc: { "refundObligation.attempts": 1 }, $set: { "refundObligation.nextAttemptAt": new Date(now.getTime() + delayMs) } },
    );
  }

  /** The refund has been applied: pending becomes done. False when someone already marked it. */
  async completeRefund(bookingId: Types.ObjectId | string, claimToken?: string): Promise<boolean> {
    return (
      (
        await Booking.updateOne(
          { _id: bookingId, "refundObligation.state": "pending", ...(claimToken ? { "refundObligation.claimToken": claimToken } : {}) },
          { $set: { "refundObligation.state": "done" } },
        )
      ).modifiedCount === 1
    );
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
