import { Injectable } from "@nestjs/common";
import type { ObjectId } from "bson";
import type { Collection } from "../../../../../database/collection";
import { InjectCollection } from "../../../../../database/collections.module";
import { DELIVERED_KEEP_SECONDS, type INotificationOutbox } from "../../../../domain/notification-outbox";
import { NotificationOutboxRepository } from "../../notification-outbox.repository";
import { notificationOutboxEntity } from "../entities/notification-outbox.entity";

@Injectable()
export class NotificationOutboxRelationalRepository implements NotificationOutboxRepository {
  constructor(@InjectCollection(notificationOutboxEntity) private readonly notices: Collection<INotificationOutbox>) {}

  async create(userId: string, title: string, body: string): Promise<INotificationOutbox> {
    return await this.notices.create({ userId, title: title.trim(), body: body.trim() });
  }

  async due(now: Date, limit: number): Promise<INotificationOutbox[]> {
    return await this.notices
      .find({ deliveredAt: { $exists: false }, nextAttemptAt: { $lte: now } })
      .sort({ nextAttemptAt: 1 })
      .limit(limit);
  }

  async delivered(id: ObjectId): Promise<void> {
    await this.notices.updateOne({ _id: id }, { $set: { deliveredAt: new Date() } });
  }

  async failed(id: ObjectId, nextAttemptAt: Date): Promise<void> {
    await this.notices.updateOne({ _id: id, deliveredAt: { $exists: false } }, { $inc: { attempts: 1 }, $set: { nextAttemptAt } });
  }

  async prune(now: Date): Promise<void> {
    await this.notices.deleteMany({ deliveredAt: { $lte: new Date(now.getTime() - DELIVERED_KEEP_SECONDS * 1000) } });
  }
}
