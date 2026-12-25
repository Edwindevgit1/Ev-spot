import type { ObjectId } from "bson";
import type { IBookingRequest } from "../../domain/booking-request";

export type ClaimResult =
  /** This worker now owns the request, as generation `gen`. `bookingId` is the id every attempt saves the booking under. */
  | { kind: "owned"; gen: number; bookingId: ObjectId }
  /** The key was used with different details. */
  | { kind: "mismatch" }
  /** Another worker owns the request right now. */
  | { kind: "in_progress" }
  /** An earlier request finished: the booking is saved. */
  | { kind: "done"; bookingId: ObjectId }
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
export type CloseResult = { kind: "closed" } | { kind: "created"; bookingId: ObjectId } | { kind: "in_progress" } | { kind: "unprovable" };

/**
 * Who is carrying out which keyed booking request. One owner at a time per driver and key, and every owner has a generation
 * that only grows. All writes below are conditional on the caller's generation being the current one, so a worker that was
 * stalled past its lease (and replaced) is refused: it returns false and changes nothing.
 */
export abstract class BookingRequestRepository {
  /**
   * Takes ownership of a key, atomically.
   *  - A new key is inserted (the unique index lets one request win). Its first generation is the clock, so a record that
   *    expired and is created again still sorts after any generation an old wallet entry may hold.
   *  - A request whose owner stopped answering (lease over) is taken over with a conditional update that raises the generation.
   *  - A request refused earlier (failed) starts again the same way, with the new details and a new booking id.
   * Of any number of workers arriving together, exactly one gets each generation.
   */
  abstract claim(userId: string, clientRequestId: string, requestHash: string, newBookingId: ObjectId, now: Date, leaseMs: number): Promise<ClaimResult>;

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
  abstract close(userId: string, clientRequestId: string, now: Date): Promise<CloseResult>;

  /** The booking is saved. Only the current generation can say so. */
  abstract complete(userId: string, clientRequestId: string, gen: number): Promise<boolean>;

  /** The request was refused for good and nothing is held: mark it failed, so the key can be used for another attempt. */
  abstract fail(userId: string, clientRequestId: string, gen: number): Promise<boolean>;

  /** The worker stopped part-way: end the lease now, so the next retry can take over at once. Does nothing for a stale worker. */
  abstract abandon(userId: string, clientRequestId: string, gen: number, now: Date): Promise<boolean>;

  abstract find(userId: string, clientRequestId: string): Promise<IBookingRequest | null>;

  /**
   * The reconciler takes a request nobody owns, as generation `gen`: only while the record is as it was read and no lease is
   * live. A retry and another reconciler are kept out until the lease ends, and every earlier worker is stale from now on.
   */
  abstract takeOver(recordId: ObjectId, readGen: number, gen: number, now: Date, leaseMs: number): Promise<boolean>;

  /** As takeOver, when the record of the request has expired: it is made again, already claimed. False when one appeared. */
  abstract claimExpired(userId: string, clientRequestId: string, bookingId: ObjectId, gen: number, now: Date, leaseMs: number): Promise<boolean>;

  /** The key's fee is being given back: close it for good. Only the current generation can. */
  abstract seal(userId: string, clientRequestId: string, gen: number, now: Date): Promise<boolean>;

  /** The request's booking id can no longer be used (it was fenced): give the current owner a new one. */
  abstract renewBookingId(userId: string, clientRequestId: string, gen: number, bookingId: ObjectId): Promise<boolean>;

  /** Forgets the finished requests whose time is over. */
  abstract prune(now: Date): Promise<void>;
}
