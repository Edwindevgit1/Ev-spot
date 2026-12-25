import { Injectable, Logger } from "@nestjs/common";
import { type LiveOwner, SubscriptionClient } from "../clients/subscription/subscription.client";
import { UserClient } from "../clients/user/user.client";
import { OwnerStanding } from "./owner-standing";

/** How long the last answer may stand in for the subscription service, for showing stations only. */
const REMEMBER_MS = 10 * 60_000;

/** Owners as the other services know them: the subscription service says who has a live plan, the user service who is blocked. */
@Injectable()
export class RemoteOwnerStanding extends OwnerStanding {
  private readonly logger = new Logger(RemoteOwnerStanding.name);
  private last?: { at: number; owners: LiveOwner[] };

  constructor(
    private readonly subscriptionClient: SubscriptionClient,
    private readonly userClient: UserClient,
  ) {
    super();
  }

  isLive(ownerId: string): Promise<boolean> {
    return this.subscriptionClient.ownerHasLiveSubscription(ownerId);
  }

  /**
   * For lists and the map. While the subscription service is down the last answer is used for a few minutes, less the plans
   * that have ended since, so that the map does not go empty; booking still asks (isLive).
   */
  async liveOwnerIds(): Promise<string[]> {
    try {
      const owners = await this.subscriptionClient.liveOwners();
      this.last = { at: Date.now(), owners };
      return owners.map((o) => o.ownerId);
    } catch (e) {
      const last = this.last;
      if (!last || Date.now() - last.at > REMEMBER_MS) throw e;
      this.logger.warn("The subscription service did not say which owners are live; using its last answer", { reason: (e as Error).name });
      return last.owners.filter((o) => !o.expiresAt || o.expiresAt.getTime() > Date.now()).map((o) => o.ownerId);
    }
  }

  async isBlocked(ownerId: string): Promise<boolean> {
    return !!(await this.userClient.account(ownerId))?.blocked;
  }

  async blockedOwnerIds(): Promise<string[]> {
    return (await this.userClient.owners()).filter((o) => o.blocked).map((o) => o.id);
  }
}
