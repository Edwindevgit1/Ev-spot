# subscription-service

Station owners' plans: the two plans and their prices, which owner is on which, and so which owners may operate. A NestJS API,
laid out like the other services. Its own PostgreSQL database: `subscription_db`.

What a plan costs and buys is here. Taking the money is the [payment service](../payment-service/README.md)'s: it asks this one
whether a month may be bought, takes the money, and asks here for the month. A month is given once however often it is asked
for, and a payment the plan refuses stays refused, so the payment service returns its money.

## Run it

```sh
npm install
cp .env.example .env     # JWT_ACCESS_SECRET must be the same as in the other services
npm run dev              # http://localhost:4011
```

The user service (4004) must be running. The payment service (4010) is needed to pay, and for payment history and the admin's
summary; without it an owner still sees and cancels their plan. **While this service is down nobody can book**: an owner's
stations can be booked only with a live plan, and that is asked here.

Outside production the API is described at <http://localhost:4011/docs>.

## Layout

```
src/
  main.ts, app.module.ts, app.setup.ts   start, the modules, and how every request is treated
  subscriptions/                         the plans: controllers, services, module
    domain/                              what the service works with, without the database
    dto/                                 what requests must look like, and what answers do
    infrastructure/persistence/          the repositories: what they do (*.repository.ts), and how with PostgreSQL (relational/)
  notifications/                         telling owners things: the outbox, and sending again what did not arrive
  notices/                               RabbitMQ, which takes notices when there is one
  legacy-import/                         bringing older plans over, and the gate that waits for it
  database/                              the connection pool, transactions, and the tables (schema.ts)
  auth/, roles/, rate-limit/             the guards: a session, its role, the internal service key, how often
  clients/                               the user, payment and notification services
  config/, */config/                     settings, checked at startup
  utils/                                 errors, validation, headers, tracing
test/                                    integration tests (*.e2e-spec.ts); unit tests (*.spec.ts) are beside the code
```

A month is given once because of row locks and unique indexes, so the repositories use SQL through `pg`, without an ORM in
between.

## Bringing the plans over

Every call answers `503 NOT_IMPORTED` until older plans are known to be here, so that no paying owner is taken for one without a
plan. A new installation has nothing to bring over: set `LEGACY_DATA=none`. The service then still asks the payment service,
once, whether it holds plans itself from when it had them.

Copy from the database that has the plans now: `payment_db` if the payment service has been running (they are newer there),
otherwise the old server's `evspot`. Back up both databases first, then:

```sh
SOURCE_MONGODB_URI=mongodb://127.0.0.1:27017/payment_db npm run import:server              # says what it would do
SOURCE_MONGODB_URI=mongodb://127.0.0.1:27017/payment_db npm run import:server -- --apply   # does it
```

It copies `subscription_plans` and `owner_subscriptions` with their ids, changes and removes nothing in the source, and writes
nothing if a document here disagrees with the source's.

## API

A browser signs in with the same cookies as everywhere else.

| Method     | Path                                                    | Who    |                                       |
| ---------- | ------------------------------------------------------- | ------ | ------------------------------------- |
| GET        | `/owner/subscription/{plans,current,history}`           | owner  | what is on offer, their plan, history |
| POST       | `/owner/subscription/{select,cancel,commission/accept}` | owner  | choose, end, or accept the terms      |
| GET        | `/admin/subscriptions/{summary,owners}`                 | admin  | figures and lists                     |
| GET        | `/admin/subscriptions/plans`                            | admin  | the plans on offer                    |
| PUT, PATCH | `/admin/subscriptions/plans/:model`, `/:model/enabled`  | admin  | a plan's price; on or off             |
| GET        | `/admin/owners/:id/subscription`                        | admin  | one owner's plan                      |
| GET        | `/health`, `/ready`                                     | anyone | alive; alive and the database answers |

`POST /internal/subscription/:operation` is for the other services only (header `x-evspot-service-key`). The operations are the
fixed list in `src/subscriptions/subscription-operations.service.ts`: who is live, for the station and booking services; what may
be paid for, giving the month, and the records of the reconciliation report, for the payment service.

## Required indexes

| Collection            | Unique index                                       |
| --------------------- | -------------------------------------------------- |
| `subscription_plans`  | `planType`                                         |
| `owner_subscriptions` | `ownerId` once for `active` and once for `pending` |

They are built at start-up. The service does not start if one cannot be built as declared, which is what existing duplicates
cause.

## Tests

```sh
npm test                  # unit + integration (needs a throwaway PostgreSQL on 5433 (or `TEST_DATABASE_URL`))
npm run test:production   # builds it and starts it with production settings
```

The booking and payment services' tests run this service beside theirs, so its packages have to be installed for
them too (`test/utils/subscription-harness.ts`). For the same reason it imports with relative paths only.
