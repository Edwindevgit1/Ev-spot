# RabbitMQ

Carries notices (booking confirmed, payment received, account blocked, new message) from the services that send them to the
notification service, and keeps each one until it is stored there.

```mermaid
flowchart LR
  senders["user, station, booking, payment, subscription, chat"] -->|"notice.&lt;service&gt;"| events{{"evspot.events (topic)"}}
  events --> notices[["notification.notices"]]
  notices --> store["notification service: stores it once, tells the open page"]
  notices -->|could not be stored| retry[["notification.notices.retry (30 s)"]]
  retry --> notices
  store -->|"not a notice, or tried for 6 hours"| dead[["notification.notices.dead"]]
  senders -.->|RabbitMQ is away: HTTP| store
```

| File              | What it is                                                               |
| ----------------- | ------------------------------------------------------------------------ |
| `Dockerfile`      | The official image with the two files below                              |
| `rabbitmq.conf`   | Memory, disk and message limits                                          |
| `enabled_plugins` | Metrics on port 15692, and the shovel that moves messages between queues |

The exchange and the queues are not set up here. The services make them when they connect:

- senders: `src/utils/noticePublisher.ts`, the same file in each (`npm run check:mesh` compares them)
- receiver: `notification-service/src/services/notification/noticeConsumer.ts`

## What is guaranteed

- **A notice in RabbitMQ is on disk.** A sender counts it as delivered only when RabbitMQ has confirmed that.
- **It may arrive twice, and is shown once.** The notification service stores one notice per `key`.
- **RabbitMQ is optional.** Without `RABBITMQ_URL`, or while RabbitMQ is down, full or silent, notices go to the notification
  service over HTTP. If that is down too, the booking, payment, subscription, user and station services keep them in their own
  database and send them later. The chat service does not: its notice is lost then, but the message itself is not.

Emails with sign-in codes stay on HTTP: whoever asks for one has to hear at once whether it was sent. So do the calls between
services that need an answer, such as payments.

## Use it in development

Set this in the `.env` of the notification service first, then of the services that send:

```sh
RABBITMQ_URL=amqp://guest:guest@localhost:5672
```

The logs then say `Notices arrive through RabbitMQ` and, after the first notice, `Notices go through RabbitMQ`.

To turn it off, empty the setting in the senders first and in the notification service last. The other way round, notices wait in
a queue that nobody reads.

## Notices that were set aside

The notification service logs an error, `A notice was set aside in the dead-letter queue`, with the reason. Nothing else raises an
alarm yet, so have your log collector watch for that line.

These run in the RabbitMQ container: put `docker compose exec rabbitmq` before them, or
`kubectl -n evspot exec statefulset/rabbitmq -c rabbitmq --`.

```sh
# How many notices are in each queue
rabbitmqctl list_queues name messages consumers

# After fixing the cause, put them back. They start afresh, and the command ends by itself
rabbitmqctl set_parameter shovel put-back '{"src-protocol": "amqp091", "src-uri": "amqp://", "src-queue": "notification.notices.dead", "dest-protocol": "amqp091", "dest-uri": "amqp://", "dest-queue": "notification.notices", "src-delete-after": "queue-length"}'
```

A notice is shown for a day after it was sent, so putting back an older one does nothing.

## Good to know

- `RABBITMQ_PASSWORD` is read when the data volume is first made. To change it later, also run
  `rabbitmqctl change_password evspot <new password>`.
- The arguments of a queue that exists cannot be changed. To change the 30 seconds, for example, empty and delete that queue first.
- One copy runs. While it restarts, notices go over HTTP.
