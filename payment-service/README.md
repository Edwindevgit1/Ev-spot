# payment-service

The money side of station owners' plans: the payments for them, the payment gateway's reports, and the platform's revenue and
commission. A Next.js app that serves only an API. Its own database: `payment_db`.

The plans themselves, and who is on which, are the [subscription service](../subscription-service/README.md)'s: this one asks
it whether a month may be bought, takes the money, and asks it for the month. The money is in the owner's wallet, which the
wallet service keeps. Drivers' payments for charging are the booking service's; it asks this one what the platform keeps of each.

## Run it

```sh
npm install
cp .env.example .env     # JWT_ACCESS_SECRET must be the same as in the other services
npm run dev              # http://localhost:4010
```

The user service (4004), the wallet service (4009) and the subscription service (4011) must be running. The EV Spot server
(4001) is asked once, on the first request, whether it still holds plan payments from before this service existed.

## Bringing the payments over

Until this has been done, a deployment with older plan payments gets `503 NOT_IMPORTED` from every call. A new installation
needs nothing.

Deploy the new server first (it no longer writes them), back up both databases, then:

```sh
SOURCE_MONGODB_URI=mongodb://127.0.0.1:27017/evspot npm run import:server              # says what it would do
SOURCE_MONGODB_URI=mongodb://127.0.0.1:27017/evspot npm run import:server -- --apply   # does it
```

It copies the five collections below with their ids, changes and removes nothing on the server's side, and writes nothing if a
document here disagrees with the server's. The plans themselves are copied by the subscription service.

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
| GET    | `/health`, `/ready`                                   | anyone | alive; alive and the database answers |

`POST /internal/payment/:operation` is for the other services only (header `x-evspot-service-key`). The operations are the
fixed list in `src/services/internal/paymentOperations.ts`: commission for the booking service, the dashboard's figures for the
server, and a plan's payments for the subscription service.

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

They need the packages of the server, the wallet service and the subscription service (`npm ci` in `../server`,
`../wallet-service` and `../subscription-service`): the real wallet and subscription services run beside this one, and the
server's money report is run over the result. `crash*.test.ts` kill a real server process after each write. The booking
service's and the server's tests run this service beside theirs, so it imports with relative paths only.
