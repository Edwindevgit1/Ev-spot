import { Injectable } from "@nestjs/common";
import type { ObjectId } from "bson";
import type { OwnerAccessDto } from "./dto/subscription.dto";
import { SubscriptionRepository } from "./infrastructure/persistence/subscription.repository";

/** Which owners may operate now: those with a live subscription. */
@Injectable()
export class OwnerAccessService {
  constructor(private readonly subscriptionRepository: SubscriptionRepository) {}

  /** Owners with a live subscription, and until when if it ends by itself. Stations of every other owner are hidden from drivers. */
  async liveOwners(now: Date = new Date()): Promise<{ ownerId: ObjectId; expiresAt: Date | null }[]> {
    return (await this.subscriptionRepository.live(now)).map((s) => ({ ownerId: s.ownerId, expiresAt: s.planType === "fixed" ? (s.expiryDate ?? null) : null }));
  }

  async ownerHasLiveSubscription(ownerId: string | ObjectId, now: Date = new Date()): Promise<boolean> {
    return (await this.subscriptionRepository.live(now, ownerId)).length > 0;
  }

  async accessOf(ownerId: string): Promise<OwnerAccessDto> {
    const live = await this.ownerHasLiveSubscription(ownerId);
    return { receiveBookings: live, startSessions: live, receivePayouts: live, showOnMap: live };
  }
}
