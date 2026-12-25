export interface Notice {
  /** The notification service stores one notice per key, so a repeat never shows twice. */
  key: string;
  userId: string;
  title: string;
  body: string;
}

/** What this service asks of the notification service. */
export abstract class NotificationClient {
  /** True when the notification service has the notice (new or a repeat), or RabbitMQ keeps it for it. Never throws. */
  abstract deliver(notice: Notice): Promise<boolean>;
}
