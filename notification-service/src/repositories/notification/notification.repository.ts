import mongoose from "mongoose";
import type { INotificationRepository } from "@/interfaces/repository/INotificationRepository";
import { type INotification, Notification, NOTIFICATION_TTL_SECONDS } from "@/models/notification/notification.model";

/** The oldest a notification can be and still be shown. Matches the TTL, so nothing expired is listed while the sweep catches up. */
const oldestShown = () => new Date(Date.now() - NOTIFICATION_TTL_SECONDS * 1000);

// This file only talks to MongoDB. Business rules live in the service layer.
export class NotificationRepository implements INotificationRepository {
  async createOnce(data: { key: string; userId: string; title: string; body: string; createdAt?: Date }): Promise<boolean> {
    try {
      await Notification.create({ ...data, ...(data.createdAt ? { createdAt: data.createdAt } : {}) });
      return true;
    } catch (e) {
      // The unique key: this notice is already here.
      if ((e as { code?: number }).code === 11000) return false;
      throw e;
    }
  }

  async listForUser(userId: string, limit: number): Promise<INotification[]> {
    return await Notification.find({ userId, createdAt: { $gte: oldestShown() } })
      .sort({ createdAt: -1 })
      .limit(limit);
  }

  async countUnread(userId: string): Promise<number> {
    return await Notification.countDocuments({ userId, readAt: { $exists: false }, createdAt: { $gte: oldestShown() } });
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
