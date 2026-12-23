# payment-service

What station owners pay EV Spot for: their plans and subscriptions, the payments for them, the payment gateway's reports, and
the platform's revenue and commission. A Next.js app that serves only an API. Its own database: `payment_db`.

A plan payment and the plan it buys are in this one database. The money itself is in the owner's wallet, which the wallet
service keeps. Drivers' payments for charging are the booking service's; it asks this one what the platform keeps of each.

## Run it

```sh
npm install
cp .env.example .env     # JWT_ACCESS_SECRET must be the same as in the other services
npm run dev              # http://localhost:4010
```

The user service (4004) and the wallet service (4009) must be running. The EV Spot server (4001) is asked once, on the first
request, whether it still holds plans from before this service existed. **While this service is down nobody can book**: an
owner's stations can be booked only with a live plan, and that is asked here.

## Bringing the plans over

Until this has been done, a deployment with older plans gets `503 NOT_IMPORTED` from every call, so that no paying owner is
taken for one without a plan. A new installation needs nothing.

Deploy the new server first (it no longer writes plans), back up both databases, then:

```sh
SOURCE_MONGODB_URI=mongodb://127.0.0.1:27017/evspot npm run import:server              # says what it would do
SOURCE_MONGODB_URI=mongodb://127.0.0.1:27017/evspot npm run import:server -- --apply   # does it
```

It copies the seven collections below with their ids, changes and removes nothing on the server's side, and writes nothing if
a document here disagrees with the server's.

## API

A browser signs in with the same cookies as everywhere else.

| Method     | Path                                                                 | Who    |                                              |
| ---------- | -------------------------------------------------------------------- | ------ | -------------------------------------------- |
| GET        | `/owner/subscription/{plans,current,history,commissions}`            | owner  | what is on offer, their plan and its history |
| POST       | `/owner/subscription/{select,cancel,commission/accept}`              | owner  | choose, end, or accept a plan's terms        |
| POST       | `/owner/subscription/fixed/{pay,renew}/wallet`                       | owner  | pay the month from the wallet                |
| POST       | `/owner/subscription/fixed/{pay,renew}`                              | owner  | open a gateway order for the month           |
| POST       | `/owner/subscription/payments/:id/{verify,test}`                     | owner  | after the checkout; the test payment         |
| GET        | `/admin/subscriptions/{summary,owners,payments,revenue,commissions}` | admin  | figures and lists                            |
| GET        | `/admin/subscriptions/plans`                                         | admin  | the plans on offer                           |
| PUT, PATCH | `/admin/subscriptions/plans/:model`, `/:model/enabled`               | admin  | a plan's price; on or off                    |
| GET        | `/admin/owners/:id/subscription`                                     | admin  | one owner's plan                             |
| POST       | `/webhooks/payments`                                                 | signed | the payment gateway's report                 |
| GET        | `/health`, `/ready`                                                  | anyone | alive; alive and the database answers        |

`POST /internal/payment/:operation` is for the other services only (header `x-evspot-service-key`). The operations are the
fixed list in `src/services/internal/paymentOperations.ts`: commission for the booking service, live owners and the
dashboard's figures for the server.

## Money

How a payment survives a crash, and what happens to a capture that buys nothing, is in
[PAYMENT-DESIGN.md](../PAYMENT-DESIGN.md#plan-payments-wallet-and-gateway). In short: each step can be repeated without
moving money twice, and a payment left half way is finished by the owner's next request or by the sweep (`SWEEP_INTERVAL_MS`).

There is no real payment gateway yet. `PAYMENTS_SIMULATED=true` allows test payments and marks what they bring in as
simulated; production refuses it. Set it the same here and in the wallet service.

`npm run revenue:recover` lists paid payments with no revenue line; with `-- --apply` it adds the ones that can be proven.

### Required indexes

| Collection                | Unique index                                       |
| ------------------------- | -------------------------------------------------- |
| `subscription_plans`      | `planType`                                         |
| `owner_subscriptions`     | `ownerId` once for `active` and once for `pending` |
| `subscription_payments`   | `providerOrderId`; `providerPaymentId` (sparse)    |
| `revenue_entries`         | `paymentId`                                        |
| `commission_transactions` | `bookingId`                                        |
| `gateway_capture_reviews` | `orderId, providerPaymentId, reason`               |
| `gateway_payment_claims`  | `providerPaymentId`                                |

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

They need the packages of the server and the wallet service (`npm ci` in `../server` and `../wallet-service`): the real wallet
service runs beside this one, and the server's money report is run over the result. `crash*.test.ts` kill a real server
process after each write. The booking service's and the server's tests run this service beside theirs, so it imports with
relative paths only.
