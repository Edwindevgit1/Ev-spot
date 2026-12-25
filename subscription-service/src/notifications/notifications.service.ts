import { Injectable, Logger } from "@nestjs/common";
import { NotificationClient } from "../clients/notification/notification.client";
import type { INotificationOutbox } from "./domain/notification-outbox";
import { NotificationOutboxRepository } from "./infrastructure/persistence/notification-outbox.repository";

const RETRY_BASE_MS = 5_000;
const RETRY_MAX_MS = 15 * 60_000;
const BATCH = 100;

/**
 * Tells people things. Each notice is saved to the outbox first, then handed to the notification service right away; one
 * that does not get there is handed over again by NotificationRelayService, waiting longer after each failure.
 */
@Injectable()
export class NotificationsService {
  private readonly logger = new Logger(NotificationsService.name);

  constructor(
    private readonly notificationClient: NotificationClient,
    private readonly notificationOutboxRepository: NotificationOutboxRepository,
  ) {}

  /** Tells a person something. Never throws: a failed notice must not fail the action behind it. */
  async notify(userId: string, title: string, body: string): Promise<void> {
    try {
      const notice = await this.notificationOutboxRepository.create(userId, title, body);
      await this.deliver(notice);
    } catch (err) {
      this.logger.error("Could not save a notification", err);
    }
  }

  /** Hands the notification service every notice that is due. Returns how many it took. */
  async deliverPending(limit = BATCH): Promise<number> {
    await this.notificationOutboxRepository.prune();
    const due = await this.notificationOutboxRepository.due(new Date(), limit);
    let delivered = 0;
    for (const notice of due) if (await this.deliver(notice)) delivered++;
    return delivered;
  }

  private async deliver(notice: INotificationOutbox): Promise<boolean> {
    const ok = await this.notificationClient.deliver({ key: notice._id.toString(), userId: notice.userId.toString(), title: notice.title, body: notice.body, createdAt: notice.createdAt });
    if (ok) {
      await this.notificationOutboxRepository.delivered(notice._id);
    } else {
      const wait = Math.min(RETRY_BASE_MS * 2 ** notice.attempts, RETRY_MAX_MS);
      await this.notificationOutboxRepository.failed(notice._id, new Date(Date.now() + wait));
    }
    return ok;
  }
}
