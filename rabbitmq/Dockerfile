# RabbitMQ with EV Spot's settings. The exchange and the queues are made by the services that use them (see README.md).
FROM rabbitmq:4.4-alpine
COPY --chown=rabbitmq:rabbitmq rabbitmq.conf /etc/rabbitmq/conf.d/90-evspot.conf
COPY --chown=rabbitmq:rabbitmq enabled_plugins /etc/rabbitmq/enabled_plugins
EXPOSE 5672
# It listens only when everything else has started. RabbitMQ's own check starts a whole Erlang machine each time.
HEALTHCHECK --interval=5s --timeout=5s --start-period=60s --retries=12 CMD nc -z 127.0.0.1 5672
