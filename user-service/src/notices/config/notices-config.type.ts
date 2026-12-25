export type NoticesConfig = {
  /** RabbitMQ, which keeps the notices until the notification service has stored them. Unset, they go over HTTP. Holds a password. */
  rabbitmqUrl?: string;
};
