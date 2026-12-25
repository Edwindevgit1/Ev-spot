# payment-service

The money side of station owners' plans: the payments for them, the payment gateway's reports, and the platform's revenue and
commission. Also the admin's dashboard and the money reconciliation report, which put these beside what other services hold. A NestJS API with its
own database, `payment_db`.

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

Outside production the API is described at <http://localhost:4010/docs>.

## Bringing the payments over

Plan payments from before this service existed are in the old server's database (`evspot`). Until they are here, every call
answers `503 NOT_IMPORTED`. A new installation has nothing to bring over: set `LEGACY_DATA=none`.

Stop the old server, back up both databases, then:

```sh
SOURCE_MONGODB_URI=mongodb://127.0.0.1:27017/evspot npm run import:server              # says what it would do
SOURCE_MONGODB_URI=mongodb://127.0.0.1:27017/evspot npm run import:server -- --apply   # does it
```

It copies the first five collections below with their ids, changes and removes nothing on the old side, and writes nothing if a
document here disagrees with it. The plans themselves are copied by the subscription service.

## API

A browser signs in with the same cookies as everywhere else.

| Method | Path                                                  | Who              |                                       |
| ------ | ----------------------------------------------------- | ---------------- | ------------------------------------- |
| GET    | `/owner/subscription/commissions`                     | owner            | what the platform took                |
| POST   | `/owner/subscription/fixed/{pay,renew}/wallet`        | owner            | pay the month from the wallet         |
| POST   | `/owner/subscription/fixed/{pay,renew}`               | owner            | open a gateway order for the month    |
| POST   | `/owner/subscription/payments/:id/{verify,test}`      | owner            | after the checkout; the test payment  |
| GET    | `/admin/subscriptions/{payments,revenue,commissions}` | admin            | figures and lists                     |
| POST   | `/webhooks/payments`                                  | signed           | the payment gateway's report          |
| GET    | `/payments/topups`                                    | anyone signed in | whether Razorpay is set up            |
| POST   | `/payments/topups`, `/payments/topups/:id/confirm`    | driver, owner    | add money to the wallet               |
| POST   | `/webhooks/topups`                                    | signed           | Razorpay's report                     |
| GET    | `/admin/dashboard`                                    | admin            | the platform's figures, in one read   |
| GET    | `/health`, `/ready`                                   | anyone           | alive; alive and the database answers |

`POST /internal/payment/:operation` is for the other services only (header `x-evspot-service-key`). The operations are the
fixed list in `src/payments/payment-operations.service.ts`: commission for the booking service, and a plan's payments and the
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
[PAYMENT-DESIGN.md](../docs/design/PAYMENT-DESIGN.md#plan-payments-wallet-and-gateway). In short: each step can be repeated without
moving money twice, and a payment left half way is finished by the owner's next request or by the sweep (`SWEEP_INTERVAL_MS`).

Plans are paid from the owner's wallet. The gateway orders for a plan (`fixed/pay`, `payments/:id/verify`) have no real gateway
behind them. `PAYMENTS_SIMULATED=true` allows test payments and marks what they bring in as simulated; production refuses it.
Set it the same here and in the wallet service.

### Adding money with Razorpay

Drivers and owners add money to their wallet in Razorpay's own window, so card and UPI details never reach EV Spot.

1. In the [Razorpay dashboard](https://dashboard.razorpay.com), switch to **Test Mode** and make a key under API Keys.
2. Put `RAZORPAY_KEY_ID` (`rzp_test_…`) and `RAZORPAY_KEY_SECRET` in this service's `.env`, and restart it.
3. Open the wallet and add money with one of
   [Razorpay's test cards](https://razorpay.com/docs/payments/payments/test-card-details/).

Production takes only live keys, and everything else only test keys. On a server, also add a webhook in the dashboard: the
address `https://<your address>/api/webhooks/topups`, the event `payment.captured`, and a secret that you also set as
`RAZORPAY_WEBHOOK_SECRET`. Razorpay cannot reach your own machine, and it is not needed there.

The wallet is credited only when Razorpay itself says that it took the money, for that order and amount: asked when the browser
reports a payment, told by the webhook, or asked by the sweep 2 minutes later and then less and less often for about 4 days.
Whichever comes first adds the money, once (`topup:<id>` in the wallet's history). A payment that fits no top-up moves nothing:
it is logged as an error and kept in `gateway_capture_reviews`. Top-ups are in the collection `wallet_top_ups`.

`npm run revenue:recover` lists paid payments with no revenue line; with `-- --apply` it adds the ones that can be proven.

### Required indexes

| Collection                | Unique index                                    |
| ------------------------- | ----------------------------------------------- |
| `subscription_payments`   | `providerOrderId`; `providerPaymentId` (sparse) |
| `revenue_entries`         | `paymentId`                                     |
| `commission_transactions` | `bookingId`                                     |
| `gateway_capture_reviews` | `orderId, providerPaymentId, reason`            |
| `gateway_payment_claims`  | `providerPaymentId`                             |
| `wallet_top_ups`          | `orderId`; `providerPaymentId` (sparse)         |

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
`test/crash-*.e2e-spec.ts` kill a real server process after each write. The booking service's tests run this service beside
theirs (`test/utils/payment-harness.ts`).
