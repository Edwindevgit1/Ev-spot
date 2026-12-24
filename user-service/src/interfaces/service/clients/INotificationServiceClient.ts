export interface INotice {
  /** The notification service stores a notice once per key. At most 64 characters. */
  key: string;
  userId: string;
  title: string;
  body: string;
  createdAt: Date;
}

export interface INotificationServiceClient {
  /** True when the notification service has it, or RabbitMQ keeps it for it. */
  deliver(notice: INotice): Promise<boolean>;
}
