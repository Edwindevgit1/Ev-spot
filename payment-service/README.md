# payment-service

The money side of station owners' plans: the payments for them, the payment gateway's reports, and the platform's revenue and
commission. Also the admin's dashboard and the money reconciliation report, which put these beside what other services hold. A Next.js app that serves only an API. Its own database: `payment_db`.

The plans themselves, and who is on which, are the [subscription service](../subscription-service/README.md)'s: this one asks
it whether a month may be bought, takes the money, and asks it for the month. The money is in the owner's wallet, which the
wallet service keeps. Drivers' payments for charging are the booking service's; it asks this one what the platform keeps of each.

## Run it

```sh
npm install
cp .env.example .env     # JWT_ACCESS_SECRET must be the same as in the other services
npm run dev              # http://localhost:4010
```

The user service (4004), the wallet service (4009) and the subscription service (4011) must be running; the dashboard also
needs the station service (4006) and the booking service (4007). On a new installation set `LEGACY_DATA=none`.

## Bringing the payments over

Plan payments from before this service existed are in the old server's database (`evspot`). Until they are here, every call
answers `503 NOT_IMPORTED`. A new installation has nothing to bring over: set `LEGACY_DATA=none`.

Stop the old server, back up both databases, then:

```sh
SOURCE_MONGODB_URI=mongodb://127.0.0.1:27017/evspot npm run import:server              # says what it would do
SOURCE_MONGODB_URI=mongodb://127.0.0.1:27017/evspot npm run import:server -- --apply   # does it
```

It copies the five collections below with their ids, changes and removes nothing on the old side, and writes nothing if a
document here disagrees with it. The plans themselves are copied by the subscription service.

## API

A browser signs in with the same cookies as everywhere else.

| Method | Path                                                  | Who    |                                       |
| ------ | ----------------------------------------------------- | ------ | ------------------------------------- |
| GET    | `/owner/subscription/commissions`                     | owner  | what the platform took                |
| POST   | `/owner/subscription/fixed/{pay,renew}/wallet`        | owner  | pay the month from the wallet         |
| POST   | `/owner/subscription/fixed/{pay,renew}`               | owner  | open a gateway order for the month    |
| POST   | `/owner/subscription/payments/:id/{verify,test}`      | owner  | after the checkout; the test payment  |
| GET    | `/admin/subscriptions/{payments,revenue,commissions}` | admin  | figures and lists                     |
| POST   | `/webhooks/payments`                                  | signed | the payment gateway's report          |
| GET    | `/admin/dashboard`                                    | admin  | the platform's figures, in one read   |
| GET    | `/health`, `/ready`                                   | anyone | alive; alive and the database answers |

`POST /internal/payment/:operation` is for the other services only (header `x-evspot-service-key`). The operations are the
fixed list in `src/services/internal/paymentOperations.ts`: commission for the booking service, and a plan's payments and the
platform's totals for the subscription service.

## The reconciliation report

Compares wallet balances and history, bookings, walk-ins and plan records with each other and prints what does not agree. It
changes nothing. It reads this service's database and asks the wallet, booking and subscription services for the rest, so they
must be running.

```sh
npm run reconcile:report                                             # everything
npm run reconcile:report -- --json --confirmed-only --grace=60       # for a script
npm run reconcile:report -- --require-read-only                      # only with a database user that cannot write
```

Exit code 2 means a confirmed discrepancy, 0 none, 1 that the report could not be made.

## Money

How a payment survives a crash, and what happens to a capture that buys nothing, is in
[PAYMENT-DESIGN.md](../PAYMENT-DESIGN.md#plan-payments-wallet-and-gateway). In short: each step can be repeated without
moving money twice, and a payment left half way is finished by the owner's next request or by the sweep (`SWEEP_INTERVAL_MS`).

There is no real payment gateway yet. `PAYMENTS_SIMULATED=true` allows test payments and marks what they bring in as
simulated; production refuses it. Set it the same here and in the wallet service.

`npm run revenue:recover` lists paid payments with no revenue line; with `-- --apply` it adds the ones that can be proven.

### Required indexes

| Collection                | Unique index                                    |
| ------------------------- | ----------------------------------------------- |
| `subscription_payments`   | `providerOrderId`; `providerPaymentId` (sparse) |
| `revenue_entries`         | `paymentId`                                     |
| `commission_transactions` | `bookingId`                                     |
| `gateway_capture_reviews` | `orderId, providerPaymentId, reason`            |
| `gateway_payment_claims`  | `providerPaymentId`                             |

They are built at start-up. The service **serves nothing** if one cannot be built as declared, which is what existing
duplicates cause. To look for them, per index:

```js
db.revenue_entries.aggregate([{ $group: { _id: "$paymentId", n: { $sum: 1 } } }, { $match: { n: { $gt: 1 } } }]);
```

Do not delete financial records to make an index build; find out why they are there.

## Tests

```sh
npm test                  # unit + integration (needs the test MongoDB on 27018)
npm run test:production   # builds it and starts it with production settings
```

They need the packages of the wallet and subscription services (`npm ci` in `../wallet-service` and
`../subscription-service`): the real services run beside this one, and the money report is run over the result.
`crash*.test.ts` kill a real server process after each write. The booking service's tests run this service beside theirs, so
it imports with relative paths only.
