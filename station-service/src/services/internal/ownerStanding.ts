/*
 * Owners as the other services know them: the subscription service says who has a live plan, the user service who is
 * blocked.
 */
import type { IOwnerStanding } from "../directory/stationDirectory";
import type { IUserServiceClient } from "@/interfaces/service/clients/IUserServiceClient";
import type { ILiveOwner, SubscriptionClient } from "@/services/clients/subscription.client";
import { Logger } from "@/utils/logger";

/** How long the last answer may stand in for the subscription service, for showing stations only. */
const REMEMBER_MS = 10 * 60_000;

export class OwnerStanding implements IOwnerStanding {
  private _last?: { at: number; owners: ILiveOwner[] };

  constructor(
    private _subscriptions: Pick<SubscriptionClient, "ownerHasLiveSubscription" | "liveOwners">,
    private _users: Pick<IUserServiceClient, "account" | "owners">,
  ) {}

  isLive(ownerId: string): Promise<boolean> {
    return this._subscriptions.ownerHasLiveSubscription(ownerId);
  }

  /**
   * For lists and the map. While the subscription service is down the last answer is used for a few minutes, less the plans
   * that have ended since, so that the map does not go empty; booking still asks (isLive).
   */
  async liveOwnerIds(): Promise<string[]> {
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

  async isBlocked(ownerId: string): Promise<boolean> {
    return !!(await this._users.account(ownerId))?.blocked;
  }

  async blockedOwnerIds(): Promise<string[]> {
    return (await this._users.owners()).filter((o) => o.blocked).map((o) => o.id);
  }
}
