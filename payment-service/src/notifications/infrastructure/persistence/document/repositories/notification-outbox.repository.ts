import { Injectable } from "@nestjs/common";
import { InjectModel } from "@nestjs/mongoose";
import type { Model, Types } from "mongoose";
import type { INotificationOutbox } from "../../../../domain/notification-outbox";
import type { NotificationOutboxRepository } from "../../notification-outbox.repository";
import { NotificationOutboxSchemaClass } from "../entities/notification-outbox.schema";
import { NotificationOutboxMapper } from "../mappers/notification-outbox.mapper";

@Injectable()
export class NotificationOutboxDocumentRepository implements NotificationOutboxRepository {
  constructor(@InjectModel(NotificationOutboxSchemaClass.name) private readonly notificationOutboxModel: Model<NotificationOutboxSchemaClass>) {}

  async create(userId: string, title: string, body: string): Promise<INotificationOutbox> {
    return NotificationOutboxMapper.toDomain(await this.notificationOutboxModel.create({ userId, title, body }));
  }

  async due(now: Date, limit: number): Promise<INotificationOutbox[]> {
    const due = await this.notificationOutboxModel
      .find({ deliveredAt: { $exists: false }, nextAttemptAt: { $lte: now } })
      .sort({ nextAttemptAt: 1 })
      .limit(limit);
    return due.map(NotificationOutboxMapper.toDomain);
  }

  async delivered(id: Types.ObjectId): Promise<void> {
    await this.notificationOutboxModel.updateOne({ _id: id }, { $set: { deliveredAt: new Date() } });
  }

  async failed(id: Types.ObjectId, nextAttemptAt: Date): Promise<void> {
    await this.notificationOutboxModel.updateOne({ _id: id, deliveredAt: { $exists: false } }, { $inc: { attempts: 1 }, $set: { nextAttemptAt } });
  }
}
