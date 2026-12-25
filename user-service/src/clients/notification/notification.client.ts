export interface Notice {
  /** Stored once per key, however often it is sent. */
  key: string;
  userId: string;
  title: string;
  body: string;
  createdAt: Date;
}

/** What this service asks of the notification service. */
export abstract class NotificationClient {
  /** True when the notification service has the notice (new or a repeat), or RabbitMQ keeps it for it. Never throws. */
  abstract deliver(notice: Notice): Promise<boolean>;
}
