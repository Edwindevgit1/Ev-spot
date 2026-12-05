import mongoose from "mongoose";
import type { INotificationRepository } from "../interfaces/repository/INotificationRepository.js";
import { type INotification, Notification } from "../models/notification.model.js";

export class NotificationRepository implements INotificationRepository {
  async create(userId: string, title: string, body: string): Promise<INotification> {
    return await Notification.create({ userId, title, body });
  }

  async listForUser(userId: string, limit: number): Promise<INotification[]> {
    return await Notification.find({ userId }).sort({ createdAt: -1 }).limit(limit);
  }

  async countUnread(userId: string): Promise<number> {
    return await Notification.countDocuments({ userId, readAt: { $exists: false } });
  }

  async markRead(userId: string, notificationId: string): Promise<boolean> {
    if (!mongoose.isValidObjectId(notificationId)) return false;
    const r = await Notification.updateOne({ _id: notificationId, userId }, { $set: { readAt: new Date() } });
    return r.matchedCount > 0;
  }

  async markAllRead(userId: string): Promise<void> {
    await Notification.updateMany({ userId, readAt: { $exists: false } }, { $set: { readAt: new Date() } });
  }
}
