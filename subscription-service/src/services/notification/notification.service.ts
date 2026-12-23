import { Logger } from "../../utils/logger";
import type { INotificationService } from "./INotificationService";
import type { INotificationServiceClient } from "./INotificationServiceClient";
import type { INotificationOutbox } from "../../models/notificationOutbox.model";
import { NotificationOutboxRepository } from "../../repositories/notificationOutbox.repository";

const RETRY_BASE_MS = 5_000;
const RETRY_MAX_MS = 15 * 60_000;
const BATCH = 100;

/**
 * Tells people things. Each notice is saved to the outbox first, then handed to the notification service right away; one
 * that does not get there is handed over again by NotificationRelay, waiting longer after each failure.
 */
export class NotificationService implements INotificationService {
  constructor(
    private _client: INotificationServiceClient,
    private _outbox: NotificationOutboxRepository = new NotificationOutboxRepository(),
  ) {}

  async notify(userId: string, title: string, body: string): Promise<void> {
    try {
      const notice = await this._outbox.create(userId, title, body);
      await this.deliver(notice);
    } catch (err) {
      Logger.error("Could not save a notification", err);
    }
  }

  async deliverPending(limit = BATCH): Promise<number> {
    await this._outbox.prune();
    const due = await this._outbox.due(new Date(), limit);
    let delivered = 0;
    for (const notice of due) if (await this.deliver(notice)) delivered++;
    return delivered;
  }

  private async deliver(notice: INotificationOutbox): Promise<boolean> {
    const ok = await this._client.deliver({ key: notice._id.toString(), userId: notice.userId.toString(), title: notice.title, body: notice.body, createdAt: notice.createdAt });
    if (ok) {
      await this._outbox.delivered(notice._id);
    } else {
      const wait = Math.min(RETRY_BASE_MS * 2 ** notice.attempts, RETRY_MAX_MS);
      await this._outbox.failed(notice._id, new Date(Date.now() + wait));
    }
    return ok;
  }
}
