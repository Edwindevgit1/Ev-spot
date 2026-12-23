# wallet-service

EV Spot's money at rest: every driver's and owner's balance, and the history of how it got there. A Next.js app that serves
only an API. Its own database: `wallet_db`.

The booking service and the payment service decide what is owed and why. This service moves the money, once, and keeps the
line that says so.

## Run it

```sh
npm install
cp .env.example .env     # JWT_ACCESS_SECRET must be the same as in the other services
npm run dev              # http://localhost:4009
```

The user service (4004) must be running. The EV Spot server (4001) is asked once, on the first request, whether it still
holds wallets from before this service existed.

## Bringing the wallets over

Until this has been done, a deployment with older wallets gets `503 NOT_IMPORTED` from every wallet call, so that nobody
is shown an empty wallet or charged against one. A new installation needs nothing.

Deploy the new server first (it no longer writes wallets), back up both databases, then:

```sh
SOURCE_MONGODB_URI=mongodb://127.0.0.1:27017/evspot npm run import:server              # says what it would do
SOURCE_MONGODB_URI=mongodb://127.0.0.1:27017/evspot npm run import:server -- --apply   # does it
```

It copies `wallets` and `wallet_transactions` with their ids, changes and removes nothing on the server's side, writes
nothing if a document here disagrees with the server's, and checks the totals before the service starts serving.

## API

A browser signs in with the same cookies as everywhere else.

| Method | Path                  | Who    |                                       |
| ------ | --------------------- | ------ | ------------------------------------- |
| GET    | `/wallet`             | driver | balance and recent history            |
| POST   | `/wallet/topup`       | driver | test money, only while it is allowed  |
| GET    | `/owner/wallet`       | owner  | balance (their earnings) and history  |
| POST   | `/owner/wallet/topup` | owner  | the same test money                   |
| GET    | `/health`, `/ready`   | anyone | alive; alive and the database answers |

`POST /internal/wallet/:operation` is for the other services only (header `x-evspot-service-key`). The operations are the
fixed list in `src/services/wallet/walletOperations.ts`. Each takes the key that makes it safe to send twice; none adds
money that nothing paid for.

`PAYMENTS_SIMULATED=true` allows test top-ups. There is no payment gateway for wallets, and production refuses the setting.

## Tests

```sh
npm test                  # unit + integration (needs the test MongoDB on 27018)
npm run test:production   # builds it and starts it with production settings
```

The booking service's, the payment service's and the server's tests run this service beside theirs, so its packages have to be installed for
them too. For the same reason it imports with relative paths only.
