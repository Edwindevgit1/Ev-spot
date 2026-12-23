# booking-service

EV Spot bookings and walk-ins: who gets a charger, when, and the energy payment that follows. A Next.js app that serves
only an API. Its own database: `booking_db`.

## Run it

```sh
npm install
cp .env.example .env     # JWT_ACCESS_SECRET must be the same as in the other services
npm run dev              # http://localhost:4007
```

The server (4001), the wallet service (4009), the payment service (4010), the subscription service (4011) and the user service (4004) must be running.
Without any of the first three nothing can be booked or paid: requests answer 503, and what was already under way is finished by the sweeps once it is back.

| Command                              | What it does                                                               |
| ------------------------------------ | -------------------------------------------------------------------------- |
| `npm run build` then `npm start`     | the production server                                                      |
| `npm test`                           | unit and integration tests (see below)                                     |
| `npm run test:production`            | builds the service, starts it as deployed, and calls every route           |
| `npm run typecheck` / `npm run lint` | types / ESLint                                                             |
| `npm run obligations:report`         | read only: refunds, payouts, claims and held fees still owed, and if stuck |
| `npm run import:server`              | once: bring over bookings made before this service existed (see below)     |

The tests need the throwaway MongoDB on port 27018 and the packages of the server, the wallet, payment and subscription
services (`npm ci` in `../server`, `../wallet-service`, `../payment-service` and `../subscription-service`): the integration tests run the real ones beside this service, so wallet and
commission calls go over HTTP to the real code.

## API

| Method    | Path                                                                | Who                        |
| --------- | ------------------------------------------------------------------- | -------------------------- |
| GET       | `/bookings/quote`, `/bookings/slots`, `/bookings/taken`             | a driver: price and times  |
| GET, POST | `/bookings`                                                         | a driver                   |
| PATCH     | `/bookings/:id/{cancel,pay}`                                        | the driver of that booking |
| POST      | `/bookings/requests/:clientRequestId/close`                         | the driver who sent it     |
| GET, POST | `/walk-ins`                                                         | a driver                   |
| POST      | `/walk-ins/:id/{cancel,pay}`                                        | the driver of that walk-in |
| GET       | `/owner/bookings`, `/owner/bookings/:id`                            | an owner                   |
| PATCH     | `/owner/bookings/:id/{confirm,reject,cancel,start,complete}`        | the station's owner        |
| PATCH     | `/owner/bookings/:id/cancellation/{approve,reject}`                 | the station's owner        |
| POST      | `/owner/bookings/:id/issues`                                        | the station's owner        |
| GET       | `/owner/walk-ins`, `/owner/walk-ins/:id`                            | an owner                   |
| PATCH     | `/owner/walk-ins/:id/{accept,reject,cancel,start,finish}`           | the station's owner        |
| GET/PATCH | `/owner/{bookings,walk-ins}/:id/energy-correction` (and `/preview`) | the station's owner        |
| PATCH     | `/admin/{bookings,walk-ins}/:id/write-off`                          | an admin                   |
| GET       | `/admin/payments/attention`                                         | an admin                   |
| GET       | `/map/stations/availability`                                        | anyone                     |
| GET       | `/health`, `/ready`                                                 | alive; alive and connected |

Only for the charging service (the internal service key, never through the gateway):

| Method | Path                         | What it does                                                                    |
| ------ | ---------------------------- | ------------------------------------------------------------------------------- |
| GET    | `/internal/charging/session` | the session in progress on `?stationId=&chargerIndex=`, or null                 |
| POST   | `/internal/charging/energy`  | finishes it with `{ kind, id, consumedKwh }`, as the owner's own entry would do |

## How it works with the other services

- **Wallet service.** Holds every balance. Each need is one call, `POST /internal/wallet/<operation>`. Every call that
  moves money carries a key, so repeating it is harmless. A refusal (not enough money) is final. No answer is not:
  whatever was held is kept, and the request or a sweep tries again.
- **Payment service.** Decides and records the platform's commission on each session (`POST /internal/payment/<operation>`).
- **Chat service.** Asks who the driver and the station owner of a booking or walk-in are (`GET /internal/chat/session`).
- **Subscription service.** Says whether an owner has a live plan (`POST /internal/subscription/<operation>`).
- **Server.** Still owns cars and which stations can be booked (`POST /internal/core/<operation>`).
- **The server's copy.** The server keeps a read-only copy of every booking and walk-in for the admin dashboard,
  activity pages and money report. Each change marks the record in the same write, and it is sent before the request is
  answered. What the server does not take, and what the sweeps change, is sent every few seconds.
- **User service.** Asked who is signed in (so a block applies at once), and for customers' names and phone numbers.
- **Notification service.** Notices are kept in an outbox here until it has taken them.

## Bookings made before this service existed

They are in the server's database. Start this service once (so its unique indexes exist), then:

```sh
SOURCE_MONGODB_URI=mongodb://127.0.0.1:27017/evspot npm run import:server              # says what it would do
SOURCE_MONGODB_URI=mongodb://127.0.0.1:27017/evspot npm run import:server -- --apply   # does it
```

It only inserts what is missing and writes nothing in the source, so it can be run again. Until a booking is imported, its
driver and owner cannot see it, and the server keeps the booking fee held for it rather than letting it be refunded.
