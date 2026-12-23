import type { Types } from "mongoose";
import { Logger } from "../../shared/utils/logger.js";
import type { SubscriptionClient } from "./subscription.client.js";
import type { ILiveOwner } from "./subscription.types.js";

/** How long the last answer may stand in for the payment service, for showing stations only. */
const REMEMBER_MS = 10 * 60_000;

export interface IOwnerAccess {
  isLive(ownerId: string): Promise<boolean>;
  liveOwnerIds(): Promise<Types.ObjectId[]>;
}

/**
 * Which owners have a live plan: only their stations are shown and bookable. The subscription service is asked each time, so a
 * plan that starts or ends shows at once.
 */
export class OwnerAccess implements IOwnerAccess {
  private _last?: { at: number; owners: ILiveOwner[] };

  constructor(private _subscriptions: Pick<SubscriptionClient, "ownerHasLiveSubscription" | "liveOwners">) {}

  /** Before a booking is taken. Never from memory: without an answer it fails, and nothing is booked. */
  isLive(ownerId: string): Promise<boolean> {
    return this._subscriptions.ownerHasLiveSubscription(ownerId);
  }

  /**
   * For lists and the map. While the subscription service is down the last answer is used for a few minutes, less the plans that
   * have ended since, so that the map does not go empty; booking still asks (isLive).
   */
  async liveOwnerIds(): Promise<Types.ObjectId[]> {
    try {
      const owners = await this._subscriptions.liveOwners();
      this._last = { at: Date.now(), owners };
      return owners.map((o) => o.ownerId);
    } catch (e) {
      const last = this._last;
      if (!last || Date.now() - last.at > REMEMBER_MS) throw e;
      Logger.warn("The subscription service did not say which owners are live; using its last answer", { reason: (e as Error).name });
      return last.owners.filter((o) => !o.expiresAt || o.expiresAt.getTime() > Date.now()).map((o) => o.ownerId);
    }
  }
}
