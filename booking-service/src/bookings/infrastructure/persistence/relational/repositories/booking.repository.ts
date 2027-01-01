import { Injectable } from "@nestjs/common";
import { BookingRepository } from "../../booking.repository";
import { ObjectId } from "bson";
import { CustomerDirectoryService } from "../../../../../clients/user/customer-directory.service";
import type { Collection } from "../../../../../database/collection";
import { InjectCollection } from "../../../../../database/collections.module";
import { isId } from "../../../../../utils/object-id";
import type { BookingStatus, IBooking } from "../../../../domain/booking";
import { bookingEntity } from "../entities/booking.entity";

@Injectable()
export class BookingRelationalRepository implements BookingRepository {
  constructor(
    @InjectCollection(bookingEntity) private readonly bookings: Collection<IBooking>,
    /** For the customer's name and contact details, which the owner sees beside a booking. */
    private readonly customerDirectoryService: CustomerDirectoryService,
  ) {}

  async listByUser(userId: string): Promise<IBooking[]> {
    return await this.bookings.find({ userId }).sort({ startsAt: -1 }).limit(200);
  }

  async findOwned(userId: string, bookingId: string): Promise<IBooking | null> {
    if (!isId(bookingId)) return null;
    return await this.bookings.findOne({ _id: bookingId, userId });
  }

  async takenStarts(stationId: string, chargerIndex: number, from: Date, to: Date): Promise<Date[]> {
    const rows = await this.bookings.find({ stationId, chargerIndex, holdsSlot: true, startsAt: { $gte: from, $lt: to } }, { startsAt: 1 });
    return rows.map((r) => r.startsAt);
  }

  async heldStartsForUser(userId: string, from: Date, to: Date): Promise<Date[]> {
    const rows = await this.bookings.find({ userId, holdsSlot: true, startsAt: { $gte: from, $lt: to } }, { startsAt: 1 });
    return rows.map((r) => r.startsAt);
  }

  async heldStartsForUserOnCharger(userId: string, stationId: string, chargerIndex: number, from: Date, to: Date): Promise<Date[]> {
    const rows = await this.bookings.find({ userId, stationId, chargerIndex, holdsSlot: true, startsAt: { $gte: from, $lt: to } }, { startsAt: 1 });
    return rows.map((r) => r.startsAt);
  }

  async reschedule(bookingId: ObjectId | string, from: Date, set: Record<string, unknown>): Promise<IBooking | null> {
    return await this.bookings.findOneAndUpdate(
      { _id: bookingId, status: { $in: ["pending", "confirmed"] }, startsAt: from, rescheduledAt: null, "cancellationRequest.requestedAt": { $exists: false } },
      { $set: set },
      { returnDocument: "after" },
    );
  }

  async nextHeldStartOnCharger(stationId: ObjectId | string, chargerIndex: number, now: Date): Promise<Date | null> {
    const [next] = await this.bookings
      .find({ stationId, chargerIndex, holdsSlot: true, status: { $in: ["pending", "confirmed", "ongoing"] }, endsAt: { $gt: now } }, { startsAt: 1 })
      .sort({ startsAt: 1 })
      .limit(1);
    return next?.startsAt ?? null;
  }

  async findUpcoming(now: Date): Promise<IBooking[]> {
    return await this.bookings.find({ status: { $in: ["pending", "confirmed"] }, holdsSlot: true, endsAt: { $gt: now } });
  }

  async activeAtStations(stationIds: ObjectId[], now: Date): Promise<Pick<IBooking, "stationId" | "chargerIndex" | "status">[]> {
    if (stationIds.length === 0) return [];
    return await this.bookings
      .find(
        {
          stationId: { $in: stationIds },
          chargerIndex: { $exists: true },
          $or: [{ status: "ongoing" }, { status: "confirmed", holdsSlot: true, startsAt: { $lte: now }, endsAt: { $gt: now } }],
        },
        { stationId: 1, chargerIndex: 1, status: 1 },
      )
      .lean();
  }

  async findByClientRequestId(userId: string, clientRequestId: string): Promise<IBooking | null> {
    return await this.bookings.findOne({ userId, clientRequestId });
  }

  async create(data: Partial<IBooking>): Promise<IBooking> {
    return await this.bookings.create(data);
  }

  async findById(bookingId: ObjectId | string): Promise<IBooking | null> {
    return await this.bookings.findById(bookingId);
  }

  async stateOfId(bookingId: ObjectId | string): Promise<"booking" | "fenced" | "none"> {
    const found = (await this.bookings.findOne({ _id: bookingId }, { voidedRequest: 1 })) as { voidedRequest?: unknown } | null;
    if (!found) return "none";
    return found.voidedRequest ? "fenced" : "booking";
  }

  async fenceId(bookingId: ObjectId | string, now: Date): Promise<"booking" | "fenced"> {
    try {
      await this.bookings.insertOne({ _id: bookingId, voidedRequest: { at: now } });
      return "fenced";
    } catch (e) {
      if ((e as { code?: number }).code !== 11000) throw e;
      const state = await this.stateOfId(bookingId);
      if (state === "none") throw e;
      return state;
    }
  }

  async transition(bookingId: ObjectId | string, from: BookingStatus[], set: Record<string, unknown>): Promise<IBooking | null> {
    return await this.bookings.findOneAndUpdate({ _id: bookingId, status: { $in: from } }, { $set: set }, { returnDocument: "after" });
  }

  async voidUnfunded(bookingId: ObjectId | string, now: Date): Promise<boolean> {
    const res = await this.bookings.updateOne(
      { _id: bookingId, status: { $in: ["pending", "confirmed"] } },
      {
        $set: { status: "cancelled", holdsSlot: false, statusNote: "This request was not completed. Nothing was charged.", cancelledAt: now, refundedPaise: 3000, paymentStatus: "refunded" },
        $unset: { clientRequestId: "", requestHash: "" },
      },
    );
    return res.modifiedCount === 1;
  }

  async findLiveKeyed(afterId: ObjectId | null, limit: number): Promise<IBooking[]> {
    return await this.bookings
      .find({ ...(afterId ? { _id: { $gt: afterId } } : {}), holdsSlot: true, status: { $in: ["pending", "confirmed"] }, clientRequestId: { $type: "string" } })
      .sort({ _id: 1 })
      .limit(limit);
  }

  async claimPendingRefund(now: Date, leaseMs: number, exclude: (ObjectId | string)[] = []): Promise<IBooking | null> {
    return await this.bookings.findOneAndUpdate(
      {
        "refundObligation.state": "pending",
        // A refund recorded before retry times existed has none (missing or null): it is due at once.
        $or: [{ "refundObligation.nextAttemptAt": { $lte: now } }, { "refundObligation.nextAttemptAt": null }],
        ...(exclude.length ? { _id: { $nin: exclude } } : {}),
      },
      // The token is what this worker's later writes are checked against: a worker that was slow past its lease holds an old one.
      { $set: { "refundObligation.nextAttemptAt": new Date(now.getTime() + leaseMs), "refundObligation.claimToken": new ObjectId().toString() } },
      { sort: { "refundObligation.nextAttemptAt": 1, _id: 1 }, returnDocument: "after" },
    );
  }

  async deferRefund(bookingId: ObjectId | string, claimToken: string | undefined, now: Date, delayMs: number, reason?: string): Promise<void> {
    await this.bookings.updateOne(
      { _id: bookingId, "refundObligation.state": "pending", ...(claimToken ? { "refundObligation.claimToken": claimToken } : {}) },
      {
        $inc: { "refundObligation.attempts": 1 },
        $set: { "refundObligation.nextAttemptAt": new Date(now.getTime() + delayMs), "refundObligation.lastAttemptAt": now, ...(reason ? { "refundObligation.lastError": reason } : {}) },
      },
    );
  }

  async completeRefund(bookingId: ObjectId | string, claimToken?: string): Promise<boolean> {
    return (
      (
        await this.bookings.updateOne(
          { _id: bookingId, "refundObligation.state": "pending", ...(claimToken ? { "refundObligation.claimToken": claimToken } : {}) },
          { $set: { "refundObligation.state": "done" }, $unset: { "refundObligation.lastError": "" } },
        )
      ).modifiedCount === 1
    );
  }

  async claimClosureRefund(now: Date, leaseMs: number, exclude: (ObjectId | string)[] = []): Promise<IBooking | null> {
    return await this.bookings.findOneAndUpdate(
      { "closureRefund.state": "pending", "closureRefund.nextAttemptAt": { $lte: now }, ...(exclude.length ? { _id: { $nin: exclude } } : {}) },
      { $set: { "closureRefund.nextAttemptAt": new Date(now.getTime() + leaseMs) } },
      { sort: { "closureRefund.nextAttemptAt": 1, _id: 1 }, returnDocument: "after" },
    );
  }

  async deferClosureRefund(bookingId: ObjectId | string, now: Date, delayMs: number, reason?: string): Promise<void> {
    await this.bookings.updateOne(
      { _id: bookingId, "closureRefund.state": "pending" },
      {
        $inc: { "closureRefund.attempts": 1 },
        $set: { "closureRefund.nextAttemptAt": new Date(now.getTime() + delayMs), "closureRefund.lastAttemptAt": now, ...(reason ? { "closureRefund.lastError": reason } : {}) },
      },
    );
  }

  async completeClosureRefund(bookingId: ObjectId | string): Promise<boolean> {
    return (
      (await this.bookings.updateOne({ _id: bookingId, "closureRefund.state": "pending" }, { $set: { "closureRefund.state": "done" }, $unset: { "closureRefund.lastError": "" } })).modifiedCount === 1
    );
  }

  async findOverrunning(now: Date): Promise<IBooking[]> {
    return await this.bookings.find({ status: "ongoing", endsAt: { $lte: now }, stopNoticeAt: null }).limit(200);
  }

  async markStopNotice(bookingId: ObjectId | string, now: Date): Promise<boolean> {
    const res = await this.bookings.updateOne({ _id: bookingId, status: "ongoing", stopNoticeAt: null }, { $set: { stopNoticeAt: now } });
    return res.modifiedCount === 1;
  }

  async findOngoingOnCharger(stationId: string, chargerIndex: number): Promise<IBooking | null> {
    return await this.bookings.findOne({ stationId, chargerIndex, status: "ongoing" }).sort({ startedAt: -1 });
  }

  async hasOngoingOnCharger(stationId: ObjectId | string, chargerIndex: number, exceptBookingId: ObjectId | string): Promise<boolean> {
    return !!(await this.bookings.exists({ stationId, chargerIndex, status: "ongoing", _id: { $ne: exceptBookingId } }));
  }

  async setRefundTransaction(bookingId: ObjectId | string, transactionId: string): Promise<void> {
    await this.bookings.updateOne({ _id: bookingId }, { $set: { refundTransactionId: transactionId } });
  }

  /*
   * What nobody answered before the slot began. Bookings that failed to close wait out their delay, and those never tried
   * sort first, so ones that keep failing can never fill the batch.
   */

  async findStaleCancellationRequests(now: Date): Promise<IBooking[]> {
    return await this.bookings
      .find({
        status: "confirmed",
        startsAt: { $lte: now },
        "cancellationRequest.requestedAt": { $exists: true },
        "cancellationRequest.decision": { $exists: false },
        $or: [{ "expiryFailure.nextAttemptAt": null }, { "expiryFailure.nextAttemptAt": { $lte: now } }],
      })
      .sort({ "expiryFailure.nextAttemptAt": 1, startsAt: 1 })
      .limit(200);
  }

  async findStalePending(now: Date): Promise<IBooking[]> {
    return await this.bookings
      .find({ status: "pending", startsAt: { $lte: now }, $or: [{ "expiryFailure.nextAttemptAt": null }, { "expiryFailure.nextAttemptAt": { $lte: now } }] })
      .sort({ "expiryFailure.nextAttemptAt": 1, startsAt: 1 })
      .limit(200);
  }

  async deferExpiry(bookingId: ObjectId | string, attempts: number, now: Date, delayMs: number, reason: string): Promise<void> {
    await this.bookings.updateOne(
      { _id: bookingId, status: { $in: ["pending", "confirmed"] } },
      { $set: { "expiryFailure.attempts": attempts, "expiryFailure.lastAttemptAt": now, "expiryFailure.nextAttemptAt": new Date(now.getTime() + delayMs), "expiryFailure.lastError": reason } },
    );
  }

  async listForStations(stationIds: ObjectId[]): Promise<IBooking[]> {
    return await this.customerDirectoryService.withCustomers(
      await this.bookings
        .find({ stationId: { $in: stationIds } })
        .sort({ createdAt: -1 })
        .limit(500),
    );
  }

  async findForStations(bookingId: string, stationIds: ObjectId[]): Promise<IBooking | null> {
    if (!isId(bookingId)) return null;
    return await this.customerDirectoryService.withCustomer(await this.bookings.findOne({ _id: bookingId, stationId: { $in: stationIds } }));
  }

  async addIssue(bookingId: ObjectId | string, from: BookingStatus[], issue: IBooking["issues"][number]): Promise<IBooking | null> {
    return await this.customerDirectoryService.withCustomer(await this.bookings.findOneAndUpdate({ _id: bookingId, status: { $in: from } }, { $push: { issues: issue } }, { returnDocument: "after" }));
  }
}
