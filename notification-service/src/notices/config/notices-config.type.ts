export type NoticesConfig = {
  /** RabbitMQ, which keeps the other services' notices until they are stored here. Unset, they arrive over HTTP only. Holds a password. */
  rabbitmqUrl?: string;
};
