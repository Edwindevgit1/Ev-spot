import type { Types } from "mongoose";
import { OwnerSubscription } from "../models/subscription.model.js";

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

/** Owners with a live subscription. Stations of every other owner are hidden from drivers. */
export const liveSubscriptionOwnerIds = async (now: Date = new Date()): Promise<Types.ObjectId[]> => (await OwnerSubscription.distinct("ownerId", liveSubscriptionFilter(now))) as Types.ObjectId[];

export const ownerHasLiveSubscription = async (ownerId: string | Types.ObjectId, now: Date = new Date()): Promise<boolean> =>
  (await OwnerSubscription.exists({ ownerId, ...liveSubscriptionFilter(now) })) !== null;

export const accessFor = (live: boolean): IOwnerAccessDTO => ({ receiveBookings: live, startSessions: live, receivePayouts: live, showOnMap: live });
