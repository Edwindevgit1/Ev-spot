/* What this server reads of plans, as the subscription service (subscription-service/) sends it. Nothing here stores or changes them. */
import type { Types } from "mongoose";

export interface ILiveOwner {
  ownerId: Types.ObjectId;
  /** When the plan ends by itself. Null: it runs until it is cancelled. */
  expiresAt: Date | null;
}
