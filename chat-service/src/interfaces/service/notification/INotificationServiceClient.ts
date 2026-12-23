export interface Notice {
  /** Stored once per key, however often it is sent. */
  key: string;
  userId: string;
  title: string;
  body: string;
}

export interface INotificationServiceClient {
  deliver(notice: Notice): Promise<void>;
}
