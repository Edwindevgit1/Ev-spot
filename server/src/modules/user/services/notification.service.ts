import { Logger } from "../../../shared/utils/logger.js";
import type { INotificationService } from "../interfaces/service/INotificationService.js";
import type { INotificationServiceClient } from "../interfaces/service/INotificationServiceClient.js";
import { type INotificationOutbox, NotificationOutbox } from "../models/notificationOutbox.model.js";

const RETRY_BASE_MS = 5_000;
const RETRY_MAX_MS = 15 * 60_000;
const BATCH = 100;

/**
 * Tells people things. Each notice is saved to the outbox first, then handed to the notification service right away; one
 * that does not get there is handed over again by NotificationRelay, waiting longer after each failure.
 */
export class NotificationService implements INotificationService {
  constructor(private _client: INotificationServiceClient) {}

  async notify(userId: string, title: string, body: string): Promise<void> {
    try {
      const notice = await NotificationOutbox.create({ userId, title, body });
      await this.deliver(notice);
    } catch (err) {
      Logger.error("Could not save a notification", err);
    }
  }

  async deliverPending(limit = BATCH): Promise<number> {
    const due = await NotificationOutbox.find({ deliveredAt: { $exists: false }, nextAttemptAt: { $lte: new Date() } })
      .sort({ nextAttemptAt: 1 })
      .limit(limit);
    let delivered = 0;
    for (const notice of due) if (await this.deliver(notice)) delivered++;
    return delivered;
  }

  private async deliver(notice: INotificationOutbox): Promise<boolean> {
    const ok = await this._client.deliver({ key: notice._id.toString(), userId: notice.userId.toString(), title: notice.title, body: notice.body, createdAt: notice.createdAt });
    if (ok) {
      await NotificationOutbox.updateOne({ _id: notice._id }, { $set: { deliveredAt: new Date() } });
    } else {
      const wait = Math.min(RETRY_BASE_MS * 2 ** notice.attempts, RETRY_MAX_MS);
      await NotificationOutbox.updateOne({ _id: notice._id, deliveredAt: { $exists: false } }, { $inc: { attempts: 1 }, $set: { nextAttemptAt: new Date(Date.now() + wait) } });
    }
    return ok;
  }
}
