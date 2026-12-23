# subscription-service

Station owners' plans: the two plans and their prices, which owner is on which, and so which owners may operate. A Next.js app
that serves only an API. Its own database: `subscription_db`.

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
fixed list in `src/services/internal/subscriptionOperations.ts`: who is live, for the station and booking services; what may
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

The booking and payment services' tests run this service beside theirs, so it imports with relative
paths only.
