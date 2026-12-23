import { API_ROUTES } from "../../../constants/apiRoutes";
import api from "../../../services/api";
import type { ApiEnvelope } from "../../../types/auth.types";

export interface UserNotification {
  id: string;
  title: string;
  body: string;
  read: boolean;
  createdAt: string;
}

export const getNotifications = async (): Promise<{ notifications: UserNotification[]; unreadCount: number }> => {
  const response = await api.get<ApiEnvelope<{ notifications: UserNotification[]; unreadCount: number }>>(API_ROUTES.USER.NOTIFICATIONS);
  return response.data.data!;
};

export const markNotificationRead = async (id: string): Promise<void> => {
  await api.patch(API_ROUTES.USER.notificationRead(id));
};

export const markAllNotificationsRead = async (): Promise<void> => {
  await api.patch(API_ROUTES.USER.NOTIFICATIONS_READ_ALL);
};
