import type { ObjectId } from "bson";
import type { BookingStatus, IBooking } from "../../domain/booking";

/** Bookings. Every change of state is one conditional update, so two people acting at once cannot both win. */
export abstract class BookingRepository {
  abstract listByUser(userId: string): Promise<IBooking[]>;

  abstract findOwned(userId: string, bookingId: string): Promise<IBooking | null>;

  /** Start times of the bookings holding a charger slot between two moments. */
  abstract takenStarts(stationId: string, chargerIndex: number, from: Date, to: Date): Promise<Date[]>;

  /** Start times of the slots this driver already holds (any station or charger) between two moments. */
  abstract heldStartsForUser(userId: string, from: Date, to: Date): Promise<Date[]>;

  /** Start times of the slots this driver holds on one charger between two moments. */
  abstract heldStartsForUserOnCharger(userId: string, stationId: string, chargerIndex: number, from: Date, to: Date): Promise<Date[]>;

  /**
   * Moves a pending or confirmed booking to another slot, once: only while it still starts at `from`, has not been moved
   * before and has no cancellation request. The unique slot indexes refuse a slot somebody else holds. Null when it has changed.
   */
  abstract reschedule(bookingId: ObjectId | string, from: Date, set: Record<string, unknown>): Promise<IBooking | null>;

  /** When the next booked slot on this charger that has not ended starts (it may be running now). Null when there is none. */
  abstract nextHeldStartOnCharger(stationId: ObjectId | string, chargerIndex: number, now: Date): Promise<Date | null>;

  /** Pending and confirmed bookings still holding a slot that has not ended. */
  abstract findUpcoming(now: Date): Promise<IBooking[]>;

  /**
   * Bookings that tie up a charger at these stations at this moment: a session in progress, or a confirmed booking whose
   * slot is running now (its driver may be on the way). A pending booking whose slot has started is left out: the owner
   * can no longer confirm it (SLOT_ENDED), and it is rejected and refunded the next time bookings are read. Read-only.
   */
  abstract activeAtStations(stationIds: ObjectId[], now: Date): Promise<Pick<IBooking, "stationId" | "chargerIndex" | "status">[]>;

  /** The driver's booking made with this idempotency key, if any. Scoped by driver: a key is never shared across drivers. */
  abstract findByClientRequestId(userId: string, clientRequestId: string): Promise<IBooking | null>;

  abstract create(data: Partial<IBooking>): Promise<IBooking>;

  abstract findById(bookingId: ObjectId | string): Promise<IBooking | null>;

  /** What is stored under a booking id: a booking, the fence that stops one being saved (see fenceId), or nothing. */
  abstract stateOfId(bookingId: ObjectId | string): Promise<"booking" | "fenced" | "none">;

  /**
   * Makes sure no booking can ever be saved under this id, by storing a tombstone there: `_id` is unique, so exactly one of
   * the two can exist. The tombstone has no user, station or status, so no booking query returns it; an index removes it
   * later. "booking" when the booking got there first: its fee must then stay.
   */
  abstract fenceId(bookingId: ObjectId | string, now: Date): Promise<"booking" | "fenced">;

  /**
   * Moves a booking to a new state only if it is still in one of the expected states. Returns null when it is not,
   * so two people acting at once cannot both win. Cancelling or rejecting should also clear `holdsSlot`.
   */
  abstract transition(bookingId: ObjectId | string, from: BookingStatus[], set: Record<string, unknown>): Promise<IBooking | null>;

  /**
   * Cancels a booking whose fee was given back (a stale worker saved it after a newer one refused the request), in one
   * atomic update: slot freed, marked refunded (so no later reject or expiry refunds it again), and the request key and
   * hash removed (so the key can be used for a fresh attempt and a replay can never return this booking).
   */
  abstract voidUnfunded(bookingId: ObjectId | string, now: Date): Promise<boolean>;

  /**
   * One batch of live keyed bookings (still holding a slot, not started), in id order after `afterId`. The sweep checks each
   * against its wallet entry. Past-slot pending bookings are left to expiry, which already treats orphans safely.
   */
  abstract findLiveKeyed(afterId: ObjectId | null, limit: number): Promise<IBooking[]>;

  /**
   * Takes the next refund that is due, for this worker: the one whose retry time is earliest, and pushes that time out by the
   * lease in the same atomic update, so concurrent workers get different ones and a worker that dies mid-way only delays that
   * refund by the lease. `exclude` lists the ones this pass already tried. Null when none is due. The caller finishes it (completeRefund) or defers it with a backoff.
   */
  abstract claimPendingRefund(now: Date, leaseMs: number, exclude?: (ObjectId | string)[]): Promise<IBooking | null>;

  /** A refund attempt failed: count it and try again after `delayMs`. It stays pending. */
  abstract deferRefund(bookingId: ObjectId | string, claimToken: string | undefined, now: Date, delayMs: number, reason?: string): Promise<void>;

  /** The refund has been applied: pending becomes done. False when someone already marked it. */
  abstract completeRefund(bookingId: ObjectId | string, claimToken?: string): Promise<boolean>;

  /** As claimPendingRefund, for a closureRefund. No token: the wallet marker makes the credit once-only whoever applies it. */
  abstract claimClosureRefund(now: Date, leaseMs: number, exclude?: (ObjectId | string)[]): Promise<IBooking | null>;

  abstract deferClosureRefund(bookingId: ObjectId | string, now: Date, delayMs: number, reason?: string): Promise<void>;

  /** Pending becomes done, once. False when someone already marked it. */
  abstract completeClosureRefund(bookingId: ObjectId | string): Promise<boolean>;

  /** The session in progress on this charger, the latest one if an early start left two. */
  abstract findOngoingOnCharger(stationId: string, chargerIndex: number): Promise<IBooking | null>;

  /** True when another session is in progress on this charger. */
  abstract hasOngoingOnCharger(stationId: ObjectId | string, chargerIndex: number, exceptBookingId: ObjectId | string): Promise<boolean>;

  /** Sessions still in progress after their slot ended, not yet told to stop. */
  abstract findOverrunning(now: Date): Promise<IBooking[]>;

  /** Marks the stop notice as sent. False when it already was, or the session is over. */
  abstract markStopNotice(bookingId: ObjectId | string, now: Date): Promise<boolean>;

  abstract setRefundTransaction(bookingId: ObjectId | string, transactionId: string): Promise<void>;

  /** Cancellation requests nobody answered before the slot began. */
  abstract findStaleCancellationRequests(now: Date): Promise<IBooking[]>;

  /** Pending bookings whose slot has already begun without an answer. */
  abstract findStalePending(now: Date): Promise<IBooking[]>;

  /** Closing an unanswered booking failed: record why, and leave it until the delay is over. Only while it is still unanswered. */
  abstract deferExpiry(bookingId: ObjectId | string, attempts: number, now: Date, delayMs: number, reason: string): Promise<void>;

  /** Bookings at these stations, newest first, with the customer filled in. */
  abstract listForStations(stationIds: ObjectId[]): Promise<IBooking[]>;

  abstract findForStations(bookingId: string, stationIds: ObjectId[]): Promise<IBooking | null>;

  /** Adds an issue note to a booking that is in one of the given states. */
  abstract addIssue(bookingId: ObjectId | string, from: BookingStatus[], issue: IBooking["issues"][number]): Promise<IBooking | null>;
}
