import { type BeforeApplicationShutdown, Injectable, Logger, type OnApplicationBootstrap } from "@nestjs/common";
import { BookingRequestRepository } from "../bookings/infrastructure/persistence/booking-request.repository";
import { NotificationOutboxRepository } from "../notifications/infrastructure/persistence/notification-outbox.repository";

const PURGE_INTERVAL_MS = 60_000;

/** Removes, on a timer, what is only kept for a while: finished booking requests past their time, and notices delivered a day ago. */
@Injectable()
export class HousekeepingService implements OnApplicationBootstrap, BeforeApplicationShutdown {
  private readonly logger = new Logger(HousekeepingService.name);
  private timer?: NodeJS.Timeout;

  constructor(
    private readonly bookingRequestRepository: BookingRequestRepository,
    private readonly notificationOutboxRepository: NotificationOutboxRepository,
  ) {}

  onApplicationBootstrap(): void {
    this.timer = setInterval(() => {
      this.purgeExpired().catch((err: unknown) => this.logger.warn("Could not remove expired records", { err }));
    }, PURGE_INTERVAL_MS);
    // Clean-up alone is no reason to keep the process running.
    this.timer.unref();
  }

  beforeApplicationShutdown(): void {
    clearInterval(this.timer);
  }

  async purgeExpired(now: Date = new Date()): Promise<void> {
    await this.bookingRequestRepository.prune(now);
    await this.notificationOutboxRepository.prune(now);
  }
}
