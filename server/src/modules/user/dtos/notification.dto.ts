export interface INotificationResponseDTO {
  id: string;
  title: string;
  body: string;
  read: boolean;
  createdAt: string;
}

export interface INotificationListResponseDTO {
  notifications: INotificationResponseDTO[];
  unreadCount: number;
}
