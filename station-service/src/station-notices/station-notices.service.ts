import { Injectable, Logger } from "@nestjs/common";
import { NotificationClient } from "../clients/notification/notification.client";
import { SubscriptionClient } from "../clients/subscription/subscription.client";
import type { Station } from "../stations/domain/station";
import { StationRepository } from "../stations/infrastructure/persistence/station.repository";
import { newDecision, stationNoticesFor } from "./station-notices-for";

const BATCH = 100;

/**
 * Tells owners about reviews and blocks: the transactional outbox, kept on the station itself. A notice is sent right after
 * the change is saved; one the notification service did not take is sent again on a timer until it is.
 */
@Injectable()
export class StationNoticesService {
  private readonly logger = new Logger(StationNoticesService.name);
  private running = false;

  constructor(
    private readonly stationRepository: StationRepository,
    private readonly notificationClient: NotificationClient,
    private readonly subscriptionClient: SubscriptionClient,
  ) {}

  /** Sends what this version of the station calls for. Never throws: on failure the timer sends it again. */
  async deliver(station: Station): Promise<void> {
    try {
      // Asked only for an approval, so that other notices do not wait for the subscription service.
      const approval = newDecision(station) && station.reviewStatus === "approved";
      const hasLivePlan = !approval || (await this.subscriptionClient.ownerHasLiveSubscription(station.ownerId));
      for (const notice of stationNoticesFor(station, hasLivePlan)) if (!(await this.notificationClient.deliver(notice))) return;
      await this.stationRepository.markNoticed(station);
    } catch (e) {
      this.logger.error("Could not send or record a station notice", e);
    }
  }

  /** One pass over everything not told yet. Returns how many stations were looked at. */
  async sweep(): Promise<number> {
    if (this.running) return 0;
    this.running = true;
    try {
      const pending = await this.stationRepository.findUnnoticed(BATCH);
      for (const station of pending) await this.deliver(station);
      return pending.length;
    } catch (e) {
      this.logger.error("Station notice pass failed", e);
      return 0;
    } finally {
      this.running = false;
    }
  }
}
