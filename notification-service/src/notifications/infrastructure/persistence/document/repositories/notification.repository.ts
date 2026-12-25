import { Injectable } from "@nestjs/common";
import { InjectModel } from "@nestjs/mongoose";
import { isValidObjectId, type Model } from "mongoose";
import { type Notification, NOTIFICATION_TTL_SECONDS } from "../../../../domain/notification";
import type { NewNotification, NotificationRepository } from "../../notification.repository";
import { NotificationSchemaClass } from "../entities/notification.schema";
import { NotificationMapper } from "../mappers/notification.mapper";

/** The oldest a notification can be and still be shown. Matches the TTL, so nothing expired is listed while the sweep catches up. */
const oldestShown = () => new Date(Date.now() - NOTIFICATION_TTL_SECONDS * 1000);

@Injectable()
export class NotificationDocumentRepository implements NotificationRepository {
  constructor(@InjectModel(NotificationSchemaClass.name) private readonly notificationModel: Model<NotificationSchemaClass>) {}

  async createOnce({ createdAt, ...data }: NewNotification): Promise<boolean> {
    try {
      await this.notificationModel.create({ ...data, ...(createdAt ? { createdAt } : {}) });
      return true;
    } catch (e) {
      // The unique key: this notice is already here.
      if ((e as { code?: number }).code === 11000) return false;
      throw e;
    }
  }

  async listForUser(userId: string, limit: number): Promise<Notification[]> {
    const found = await this.notificationModel
      .find({ userId, createdAt: { $gte: oldestShown() } })
      .sort({ createdAt: -1 })
      .limit(limit)
      .lean<NotificationSchemaClass[]>();
    return found.map((raw) => NotificationMapper.toDomain(raw));
  }

  async countUnread(userId: string): Promise<number> {
    return await this.notificationModel.countDocuments({ userId, readAt: { $exists: false }, createdAt: { $gte: oldestShown() } });
  }

  async markRead(userId: string, notificationId: string): Promise<boolean> {
    if (!isValidObjectId(notificationId)) return false;
    const r = await this.notificationModel.updateOne({ _id: notificationId, userId }, { $set: { readAt: new Date() } });
    return r.matchedCount > 0;
  }

  async markAllRead(userId: string): Promise<void> {
    await this.notificationModel.updateMany({ userId, readAt: { $exists: false } }, { $set: { readAt: new Date() } });
  }
}
