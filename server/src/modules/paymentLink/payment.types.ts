/*
 * What this server reads of plans and their money, as the payment service (payment-service/) sends it. Plans, their
 * payments and the platform's commission are there; nothing here stores or changes them.
 */
import type { Types } from "mongoose";

/** simulated: pretend money. live: collected. Records from before the mode was stored have none. */
export type PaymentMode = "simulated" | "live";

export interface ILiveOwner {
  ownerId: Types.ObjectId;
  /** When the plan ends by itself. Null: it runs until it is cancelled. */
  expiresAt: Date | null;
}
