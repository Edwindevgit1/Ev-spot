# charging-service

What EV Spot's chargers report: energy records, live progress, and the final kWh that goes on the bill. A NestJS API,
laid out like the other services. Its own PostgreSQL database: `charging_db`.

It does not decide anything about a session. The booking service says who is on a charger, and prices and collects the
energy; this service measures it. Station owners can still enter the energy by hand, as before, and whichever comes first
counts.

## Run it

```sh
npm install
cp .env.example .env     # JWT_ACCESS_SECRET must be the same as in the other services
npm run dev              # http://localhost:4008
```

The booking service (4007) and the user service (4004) must be running.

Outside production the API is described at <http://localhost:4008/docs>.

## Layout

```
src/
  main.ts, app.module.ts, app.setup.ts   start, the modules, and how every request is treated
  chargers/                              the registered chargers, their keys, and the guard that reads a key
  charging/                              the energy records: controllers, services, module
    domain/                              what the service works with, without the database
    dto/                                 what requests must look like, and what answers do
    infrastructure/persistence/          the repositories: what they do (*.repository.ts), and how with PostgreSQL (relational/)
  database/                              the connection pool, transactions, and the tables (schema.ts)
  auth/, roles/, rate-limit/             the guards: a session, its role, how often
  clients/                               the user and booking services
  config/, */config/                     settings, checked at startup
  simulator/, scripts/                   the pretend charger, and registering real ones
  utils/                                 errors, validation, headers, tracing
test/                                    integration tests (*.e2e-spec.ts); unit tests (*.spec.ts) are beside the code
```

One session at a time on a charger rests on a unique index, and a waiting reading is claimed with a row lock, so the
repositories use SQL through `pg`, without an ORM in between.

## Try it without a charger

1. Register a charger for one place at a station (`<chargerIndex>` is its place in the station's connector list, from 0):

   ```sh
   npm run charger -- register <stationId> 0      # prints the key, once
   ```

2. In the web app, have the station owner start a booking or walk-in on that charger.
3. Run the pretend charger:

   ```sh
   CHARGER_KEY=evc_... npm run simulate -- --kwh=8 --steps=16 --interval=3 --soc=20 --battery=40.5
   ```

The driver and the owner see the progress while it runs. When it stops, the session is finished with the measured energy
and the driver is asked to pay.

## What a charger sends

Every request carries `x-evspot-charger-key`. `meterWh` is the meter's running total in watt-hours; the energy of a
session is the difference between stop and start.

| Method | Path             | Body                                 | When                             |
| ------ | ---------------- | ------------------------------------ | -------------------------------- |
| POST   | `/charger/start` | `{ meterWh, socPercent? }`           | charging begins                  |
| POST   | `/charger/meter` | `{ meterWh, powerKw?, socPercent? }` | as often as progress should move |
| POST   | `/charger/stop`  | `{ meterWh, socPercent? }`           | charging ends                    |

Sending a start or a stop again is safe. Errors carry a `code`: `CHARGER_KEY_INVALID`, `NO_SESSION` (the station has not
started one here), `NOT_CHARGING`, `METER_INVALID`, `REPORT_PENDING`, `UPSTREAM_UNAVAILABLE` (try again).

This is EV Spot's own HTTP protocol, **not OCPP**. A real charger usually speaks OCPP over WebSocket, so connecting one
needs an adapter that turns its messages into these three calls. That adapter does not exist yet.

## What people read

| Method | Path                           | Who                                                                  |
| ------ | ------------------------------ | -------------------------------------------------------------------- |
| GET    | `/charging/sessions/:kind/:id` | the driver or the station's owner (`kind` is `booking` or `walk_in`) |
| GET    | `/owner/charging/records`      | an owner: their energy records, newest first                         |

The web app asks every 5 seconds while a session is on screen.

## Where a reading can end up

| `billing.state`    | Meaning                                                                                           |
| ------------------ | ------------------------------------------------------------------------------------------------- |
| `pending`          | stored, and sent again until the booking service answers                                          |
| `recorded`         | the session was finished with this reading                                                        |
| `already_finished` | the owner had entered the energy first; their figure stands                                       |
| `refused`          | the booking service cannot take it (for example more than the battery holds); the owner enters it |
| `abandoned`        | the charger never sent a stop and another session began on it                                     |

## Settings

See [.env.example](.env.example). In production `DATABASE_URL`, `JWT_ACCESS_SECRET`, `USER_SERVICE_URL`,
`BOOKING_SERVICE_URL` and `INTERNAL_SERVICE_KEY` are required.

## Tests

```sh
npm test                  # unit + integration; needs a throwaway PostgreSQL on 5433 (or `TEST_DATABASE_URL`)
npm run test:production   # builds it, starts it as deployed, and calls it
```
