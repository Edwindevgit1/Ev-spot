export interface Notice {
  /** Stored once per key, however often it is sent. */
  key: string;
  userId: string;
  title: string;
  body: string;
  /** When it happened, which a late delivery would otherwise not say. */
  createdAt: Date;
}

/** What this service asks of the notification service. */
export abstract class NotificationClient {
  /** True when it was taken. Never throws. */
  abstract deliver(notice: Notice): Promise<boolean>;
}
