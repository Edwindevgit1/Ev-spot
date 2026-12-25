export interface Notice {
  /** Stored once per key, however often it is sent. */
  key: string;
  userId: string;
  title: string;
  body: string;
}

/** What this service asks of the notification service. */
export abstract class NotificationClient {
  abstract deliver(notice: Notice): Promise<void>;
}
