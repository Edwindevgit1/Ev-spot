# chat-service

Messages between a driver and a station owner about one booking or walk-in. A NestJS API. Its own database:
`chat_db`.

Who the driver and the owner are, and whether the booking or walk-in is over, is the booking service's to say. Only those two
can read or write its conversation; admins cannot. Once it is over (completed, cancelled, rejected or written off) the
messages stay readable and no more can be sent.

New messages reach open pages over a live stream (Server-Sent Events). The first unread message of a run also makes an in-app
notification, which never carries what was said.

## Run it

```sh
npm install
cp .env.example .env     # JWT_ACCESS_SECRET must be the same as in the other services
npm run dev              # http://localhost:4012
```

The user service (4004) and the booking service (4007) must be running. Without the booking service, messages can still be
read but none sent. The notification service (4005) is only needed for the notices.

## API

Behind the gateway these are under `/api`. All need a signed-in driver or owner.

| Method and path                         | What it does                                                               |
| --------------------------------------- | -------------------------------------------------------------------------- |
| `GET /chat/conversations`               | Your conversations that have a message, newest first, and the unread total |
| `POST /chat/conversations`              | `{ kind: "booking" \| "walk_in", sessionId }`: opens its conversation      |
| `GET /chat/conversations/:id`           | The conversation and its newest 30 messages; `?before=<messageId>` older   |
| `POST /chat/conversations/:id/messages` | `{ text, clientMessageId }`: the same id again stores nothing new          |
| `PATCH /chat/conversations/:id/read`    | Marks what you received as read                                            |
| `GET /chat/unread`                      | How many messages you have not read                                        |
| `GET /chat/stream`                      | The live stream; `?session=<account id>`                                   |

`GET /health` and `GET /ready` are for the orchestrator.

Outside production the API is described at <http://localhost:4012/docs>.

## Layout

```
src/
  main.ts, app.module.ts, app.setup.ts   start, the modules, and how every request is treated
  chat/                                  one feature: controller, service, module
    domain/                              what the service works with, without the database
    dto/                                 what requests must look like, and what answers do
    infrastructure/persistence/          the repositories: what they do (*.repository.ts), and how with MongoDB (document/)
  live/                                  the open live streams
  auth/, rate-limit/                     the guards
  clients/, notices/                     the other services and RabbitMQ
  config/, */config/                     settings, checked at startup
  utils/                                 errors, validation, headers, tracing
test/                                    integration tests (*.e2e-spec.ts); unit tests (*.spec.ts) are beside the code
```

## Required indexes

Built at startup, before the service takes a request: one conversation per booking or walk-in (`{ kind, sessionId }`), and each
sent message once (`{ conversationId, senderId, clientMessageId }`).

## Tests

```sh
npm test                  # unit + integration (needs the test MongoDB on 27018)
npm run test:production   # builds it and starts it with production settings
```

The live stream is kept in this process's memory, so run **one instance**. With several, a message stored by one would not reach
a page connected to another.
