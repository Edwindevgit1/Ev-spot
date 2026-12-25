import { Injectable } from "@nestjs/common";
import { BookingRequestRepository, type ClaimResult, type CloseResult } from "../../booking-request.repository";
import { ObjectId } from "bson";
import type { Collection } from "../../../../../database/collection";
import { InjectCollection } from "../../../../../database/collections.module";
import { BOOKING_REQUEST_RETENTION_MS, type IBookingRequest } from "../../../../domain/booking-request";
import { bookingRequestEntity } from "../entities/booking-request.entity";
@Injectable()
export class BookingRequestRelationalRepository implements BookingRequestRepository {
  constructor(@InjectCollection(bookingRequestEntity) private readonly requests: Collection<IBookingRequest>) {}

  async claim(userId: string, clientRequestId: string, requestHash: string, newBookingId: ObjectId, now: Date, leaseMs: number): Promise<ClaimResult> {
    const leaseUntil = new Date(now.getTime() + leaseMs);
    for (let attempt = 0; attempt < 3; attempt++) {
      try {
        await this.requests.create({
          userId,
          clientRequestId,
          requestHash,
          state: "processing",
          bookingId: newBookingId,
          gen: now.getTime(),
          claims: 1,
          leaseUntil,
        });
        return { kind: "owned", gen: now.getTime(), bookingId: newBookingId };
      } catch (e) {
        if ((e as { code?: number }).code !== 11000) throw e;
      }
      const existing = await this.requests.findOne({ userId, clientRequestId });
      if (!existing) continue; // removed between the insert and the read: try again
      if (existing.state === "closed") return { kind: "closed" };
      if (existing.state === "failed") {
        const restarted = await this.requests.findOneAndUpdate(
          { _id: existing._id, state: "failed", gen: existing.gen },
          { $set: { state: "processing", requestHash, bookingId: newBookingId, leaseUntil }, $unset: { expiresAt: "" }, $inc: { gen: 1, claims: 1 } },
          { returnDocument: "after" },
        );
        if (restarted) return { kind: "owned", gen: restarted.gen, bookingId: restarted.bookingId };
        continue; // someone else changed it first (another restart, or a close): look again
      }
      if (existing.requestHash !== requestHash) return { kind: "mismatch" };
      if (existing.state === "done") return { kind: "done", bookingId: existing.bookingId };
      const taken = await this.requests.findOneAndUpdate(
        { _id: existing._id, state: "processing", gen: existing.gen, leaseUntil: { $lte: now } },
        { $set: { leaseUntil }, $unset: { expiresAt: "" }, $inc: { gen: 1, claims: 1 } },
        { returnDocument: "after" },
      );
      return taken ? { kind: "owned", gen: taken.gen, bookingId: taken.bookingId } : { kind: "in_progress" };
    }
    return { kind: "in_progress" };
  }

  async close(userId: string, clientRequestId: string, now: Date): Promise<CloseResult> {
    for (let attempt = 0; attempt < 3; attempt++) {
      try {
        await this.requests.create({
          userId,
          clientRequestId,
          requestHash: "closed",
          state: "closed",
          bookingId: new ObjectId(),
          gen: now.getTime(),
          claims: 0,
          leaseUntil: now,
          expiresAt: new Date(now.getTime() + BOOKING_REQUEST_RETENTION_MS),
        });
        return { kind: "closed" };
      } catch (e) {
        if ((e as { code?: number }).code !== 11000) throw e;
      }
      const existing = await this.requests.findOne({ userId, clientRequestId });
      if (!existing) continue;
      if (existing.state === "closed") return { kind: "closed" };
      if (existing.state === "done") return { kind: "created", bookingId: existing.bookingId };
      if (existing.state === "processing") return existing.leaseUntil > now ? { kind: "in_progress" } : { kind: "unprovable" };
      // failed
      if (existing.claims !== 1) return { kind: "unprovable" };
      const closed = await this.requests.updateOne({ _id: existing._id, state: "failed", gen: existing.gen, claims: 1 }, { $set: { state: "closed" }, $inc: { gen: 1 } });
      if (closed.modifiedCount === 1) return { kind: "closed" };
      // Someone restarted it meanwhile: look again.
    }
    return { kind: "in_progress" };
  }

  async complete(userId: string, clientRequestId: string, gen: number): Promise<boolean> {
    return (
      (await this.requests.updateOne({ userId, clientRequestId, gen, state: "processing" }, { $set: { state: "done", expiresAt: new Date(Date.now() + BOOKING_REQUEST_RETENTION_MS) } }))
        .modifiedCount === 1
    );
  }

  async fail(userId: string, clientRequestId: string, gen: number): Promise<boolean> {
    return (
      (await this.requests.updateOne({ userId, clientRequestId, gen, state: "processing" }, { $set: { state: "failed", expiresAt: new Date(Date.now() + BOOKING_REQUEST_RETENTION_MS) } }))
        .modifiedCount === 1
    );
  }

  async abandon(userId: string, clientRequestId: string, gen: number, now: Date): Promise<boolean> {
    return (await this.requests.updateOne({ userId, clientRequestId, gen, state: "processing" }, { $set: { leaseUntil: now } })).modifiedCount === 1;
  }

  async find(userId: string, clientRequestId: string): Promise<IBookingRequest | null> {
    return await this.requests.findOne({ userId, clientRequestId });
  }

  async takeOver(recordId: ObjectId, readGen: number, gen: number, now: Date, leaseMs: number): Promise<boolean> {
    const res = await this.requests.updateOne(
      { _id: recordId, gen: readGen, $or: [{ state: { $in: ["done", "failed"] } }, { state: "processing", leaseUntil: { $lte: now } }] },
      { $set: { state: "processing", gen, leaseUntil: new Date(now.getTime() + leaseMs) }, $unset: { expiresAt: "" }, $inc: { claims: 1 } },
    );
    return res.modifiedCount === 1;
  }

  async claimExpired(userId: string, clientRequestId: string, bookingId: ObjectId, gen: number, now: Date, leaseMs: number): Promise<boolean> {
    try {
      await this.requests.create({
        userId,
        clientRequestId,
        requestHash: "abandoned",
        state: "processing",
        bookingId,
        gen,
        claims: 1,
        leaseUntil: new Date(now.getTime() + leaseMs),
      });
      return true;
    } catch (e) {
      if ((e as { code?: number }).code !== 11000) throw e;
      return false;
    }
  }

  async seal(userId: string, clientRequestId: string, gen: number, now: Date): Promise<boolean> {
    const res = await this.requests.updateOne({ userId, clientRequestId, gen, state: "processing" }, { $set: { state: "closed", expiresAt: new Date(now.getTime() + BOOKING_REQUEST_RETENTION_MS) } });
    return res.modifiedCount === 1;
  }

  async renewBookingId(userId: string, clientRequestId: string, gen: number, bookingId: ObjectId): Promise<boolean> {
    return (await this.requests.updateOne({ userId, clientRequestId, gen, state: "processing" }, { $set: { bookingId } })).modifiedCount === 1;
  }

  async prune(now: Date): Promise<void> {
    await this.requests.deleteMany({ expiresAt: { $lte: now } });
  }
}
