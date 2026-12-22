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

/** From another service: one notice for one person. */
export interface ICreateNotificationRequestDTO {
  key: string;
  userId: string;
  title: string;
  body: string;
  /** When the sender decided to send it. Kept, so a notice that waited in its outbox is shown in its real place. */
  createdAt?: string;
}

/** From the auth service: one email, already written. */
export interface ISendEmailRequestDTO {
  to: string;
  subject: string;
  text: string;
  html: string;
}
