import mongoose, { type Types } from "mongoose";
import { BOOKING_REQUEST_RETENTION_MS, BookingRequest } from "../models/bookingRequest.model.js";

export type ClaimResult =
  /** This worker now owns the request, as generation `gen`. `bookingId` is the id every attempt saves the booking under. */
  | { kind: "owned"; gen: number; bookingId: Types.ObjectId }
  /** The key was used with different details. */
  | { kind: "mismatch" }
  /** Another worker owns the request right now. */
  | { kind: "in_progress" }
  /** An earlier request finished: the booking is saved. */
  | { kind: "done"; bookingId: Types.ObjectId }
  /** The key was closed for good: nothing is ever carried out under it again. */
  | { kind: "closed" };

/**
 * What closeRequest found. Only `closed` says that no booking exists or can still be made under the key.
 *  - closed: closed now, or before. Any later request with the key is refused before it does anything.
 *  - created: a request with the key finished and saved its booking.
 *  - in_progress: a worker holds a live lease: it may still create the booking. Ask again later.
 *  - unprovable: a worker took the request and may be stalled past its lease (or the record predates the claim count),
 *    so it cannot be proven that it will not still create the booking. Nothing is changed.
 */
export type CloseResult = { kind: "closed" } | { kind: "created"; bookingId: Types.ObjectId } | { kind: "in_progress" } | { kind: "unprovable" };

/**
 * Who is carrying out which keyed booking request. One owner at a time per driver and key, and every owner has a generation
 * that only grows. All writes below are conditional on the caller's generation being the current one, so a worker that was
 * stalled past its lease (and replaced) is refused: it returns false and changes nothing.
 */
export class BookingRequestRepository {
  /**
   * Takes ownership of a key, atomically.
   *  - A new key is inserted (the unique index lets one request win). Its first generation is the clock, so a record that
   *    expired and is created again still sorts after any generation an old wallet entry may hold.
   *  - A request whose owner stopped answering (lease over) is taken over with a conditional update that raises the generation.
   *  - A request refused earlier (failed) starts again the same way, with the new details and a new booking id.
   * Of any number of workers arriving together, exactly one gets each generation.
   */
  async claim(userId: string, clientRequestId: string, requestHash: string, newBookingId: Types.ObjectId, now: Date, leaseMs: number): Promise<ClaimResult> {
    const leaseUntil = new Date(now.getTime() + leaseMs);
    for (let attempt = 0; attempt < 3; attempt++) {
      try {
        await BookingRequest.create({
          userId,
          clientRequestId,
          requestHash,
          state: "processing",
          bookingId: newBookingId,
          gen: now.getTime(),
          claims: 1,
          leaseUntil,
          expiresAt: new Date(now.getTime() + BOOKING_REQUEST_RETENTION_MS),
        });
        return { kind: "owned", gen: now.getTime(), bookingId: newBookingId };
      } catch (e) {
        if ((e as { code?: number }).code !== 11000) throw e;
      }
      const existing = await BookingRequest.findOne({ userId, clientRequestId });
      if (!existing) continue; // removed between the insert and the read: try again
      if (existing.state === "closed") return { kind: "closed" };
      if (existing.state === "failed") {
        const restarted = await BookingRequest.findOneAndUpdate(
          { _id: existing._id, state: "failed", gen: existing.gen },
          { $set: { state: "processing", requestHash, bookingId: newBookingId, leaseUntil }, $inc: { gen: 1, claims: 1 } },
          { returnDocument: "after" },
        );
        if (restarted) return { kind: "owned", gen: restarted.gen, bookingId: restarted.bookingId };
        continue; // someone else changed it first (another restart, or a close): look again
      }
      if (existing.requestHash !== requestHash) return { kind: "mismatch" };
      if (existing.state === "done") return { kind: "done", bookingId: existing.bookingId };
      const taken = await BookingRequest.findOneAndUpdate(
        { _id: existing._id, state: "processing", gen: existing.gen, leaseUntil: { $lte: now } },
        { $set: { leaseUntil }, $inc: { gen: 1, claims: 1 } },
        { returnDocument: "after" },
      );
      return taken ? { kind: "owned", gen: taken.gen, bookingId: taken.bookingId } : { kind: "in_progress" };
    }
    return { kind: "in_progress" };
  }

  /**
   * Closes a key for good, but only when that is provably safe: when no booking exists under it and none can still be made.
   * Every step is one atomic operation on the request's record (unique per driver and key), the same record every request
   * must claim before it takes a fee or saves anything:
   *  - No record: no request with the key has ever been claimed. A closed record is inserted; a request that arrives later
   *    (say, delayed on the network) finds it at its claim and is refused before doing anything.
   *  - failed after exactly one claim: the only worker ever to take it refused it, gave back anything it held and finished its
   *    one insert attempt before marking it failed. Closed with a conditional update on that state and generation, so a
   *    request restarting it at the same moment and this close cannot both win.
   * Everything else is left alone: done (created), a live lease (in_progress), and any record a worker may still act on
   * (processing past its lease, failed after a takeover, or a record from before claims were counted): unprovable.
   */
  async close(userId: string, clientRequestId: string, now: Date): Promise<CloseResult> {
    for (let attempt = 0; attempt < 3; attempt++) {
      try {
        await BookingRequest.create({
          userId,
          clientRequestId,
          requestHash: "closed",
          state: "closed",
          bookingId: new mongoose.Types.ObjectId(),
          gen: now.getTime(),
          claims: 0,
          leaseUntil: now,
          expiresAt: new Date(now.getTime() + BOOKING_REQUEST_RETENTION_MS),
        });
        return { kind: "closed" };
      } catch (e) {
        if ((e as { code?: number }).code !== 11000) throw e;
      }
      const existing = await BookingRequest.findOne({ userId, clientRequestId });
      if (!existing) continue;
      if (existing.state === "closed") return { kind: "closed" };
      if (existing.state === "done") return { kind: "created", bookingId: existing.bookingId };
      if (existing.state === "processing") return existing.leaseUntil > now ? { kind: "in_progress" } : { kind: "unprovable" };
      // failed
      if (existing.claims !== 1) return { kind: "unprovable" };
      const closed = await BookingRequest.updateOne({ _id: existing._id, state: "failed", gen: existing.gen, claims: 1 }, { $set: { state: "closed" }, $inc: { gen: 1 } });
      if (closed.modifiedCount === 1) return { kind: "closed" };
      // Someone restarted it meanwhile: look again.
    }
    return { kind: "in_progress" };
  }

  /** The booking is saved. Only the current generation can say so. */
  async complete(userId: string, clientRequestId: string, gen: number): Promise<boolean> {
    return (await BookingRequest.updateOne({ userId, clientRequestId, gen, state: "processing" }, { $set: { state: "done" } })).modifiedCount === 1;
  }

  /** The request was refused for good and nothing is held: mark it failed, so the key can be used for another attempt. */
  async fail(userId: string, clientRequestId: string, gen: number): Promise<boolean> {
    return (await BookingRequest.updateOne({ userId, clientRequestId, gen, state: "processing" }, { $set: { state: "failed" } })).modifiedCount === 1;
  }

  /** The worker stopped part-way: end the lease now, so the next retry can take over at once. Does nothing for a stale worker. */
  async abandon(userId: string, clientRequestId: string, gen: number, now: Date): Promise<boolean> {
    return (await BookingRequest.updateOne({ userId, clientRequestId, gen, state: "processing" }, { $set: { leaseUntil: now } })).modifiedCount === 1;
  }
}
