/** What this service asks of the notification service. */
export interface INotificationServiceClient {
  /** True when the notification service has the notice (new or a repeat), or RabbitMQ keeps it for it. Never throws. */
  deliver(notice: { key: string; userId: string; title: string; body: string; createdAt: Date }): Promise<boolean>;
}
