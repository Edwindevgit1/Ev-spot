import type { ObjectId } from "bson";
import { SubscriptionRepository } from "../../repositories/subscription.repository";

/**
 * What a station owner may do. An owner without a live subscription is restricted on all four: stations are kept off
 * the map, drivers cannot book them, the owner cannot accept bookings or start sessions, and payouts are restricted.
 */
export interface IOwnerAccessDTO {
  receiveBookings: boolean;
  startSessions: boolean;
  receivePayouts: boolean;
  showOnMap: boolean;
}

const repository = new SubscriptionRepository();

/** Owners with a live subscription, and until when if it ends by itself. Stations of every other owner are hidden from drivers. */
export const liveOwners = async (now: Date = new Date()): Promise<{ ownerId: ObjectId; expiresAt: Date | null }[]> =>
  (await repository.live(now)).map((s) => ({ ownerId: s.ownerId, expiresAt: s.planType === "fixed" ? (s.expiryDate ?? null) : null }));

export const ownerHasLiveSubscription = async (ownerId: string | ObjectId, now: Date = new Date()): Promise<boolean> => (await repository.live(now, ownerId)).length > 0;

export const accessFor = (live: boolean): IOwnerAccessDTO => ({ receiveBookings: live, startSessions: live, receivePayouts: live, showOnMap: live });
