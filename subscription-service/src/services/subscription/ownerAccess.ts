import type { Types } from "mongoose";
import { OwnerSubscription } from "../../models/subscription.model";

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

/** A subscription is live when it is active and, for a fixed plan, its paid month has not run out. */
export const liveSubscriptionFilter = (now: Date = new Date()) => ({
  status: "active" as const,
  $or: [{ planType: "commission" as const }, { planType: "fixed" as const, expiryDate: { $gt: now } }],
});

/** Owners with a live subscription, and until when if it ends by itself. Stations of every other owner are hidden from drivers. */
export const liveOwners = async (now: Date = new Date()): Promise<{ ownerId: Types.ObjectId; expiresAt: Date | null }[]> => {
  const subs = await OwnerSubscription.find(liveSubscriptionFilter(now), { ownerId: 1, planType: 1, expiryDate: 1 }).lean();
  return subs.map((s) => ({ ownerId: s.ownerId, expiresAt: s.planType === "fixed" ? (s.expiryDate ?? null) : null }));
};

export const ownerHasLiveSubscription = async (ownerId: string | Types.ObjectId, now: Date = new Date()): Promise<boolean> =>
  (await OwnerSubscription.exists({ ownerId, ...liveSubscriptionFilter(now) })) !== null;

export const accessFor = (live: boolean): IOwnerAccessDTO => ({ receiveBookings: live, startSessions: live, receivePayouts: live, showOnMap: live });
