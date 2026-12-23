# station-service

EV Spot charging stations: owners add and manage their own, admins review, block and unblock them, and drivers find them on
the map, get directions, save favorites and look for chargers that fit their car. A Next.js app that serves only an API,
with the same layers as the other services. Its own database: `station_db`.

## Run it

```sh
npm install
cp .env.example .env     # JWT_ACCESS_SECRET must be the same as in the other services
npm run dev              # http://localhost:4006
```

The user service (4004) must be running: every signed-in request asks it who the account is. Drivers see stations only
while the subscription service (4011) says their owner has a live plan.

| Command                              | What it does                                                           |
| ------------------------------------ | ---------------------------------------------------------------------- |
| `npm run build` then `npm start`     | the production server                                                  |
| `npm test`                           | unit and integration tests (needs the throwaway MongoDB on port 27018) |
| `npm run typecheck` / `npm run lint` | types / ESLint                                                         |

## API

| Method        | Path                                             | Who                                                      |
| ------------- | ------------------------------------------------ | -------------------------------------------------------- |
| GET, POST     | `/stations`                                      | an owner: their stations; adding needs an approved owner |
| PATCH, DELETE | `/stations/:id`                                  | the owner of that station                                |
| POST          | `/stations/:id/resubmit`                         | the owner: send a corrected station for review again     |
| GET           | `/admin/stations?status=`, `/admin/stations/:id` | an admin: the review queue and one station               |
| PATCH         | `/admin/stations/:id/{review,block,unblock}`     | an admin                                                 |
| GET           | `/admin/owners/:id`                              | an admin: one owner with every station they listed       |
| GET           | `/map/stations?bbox=west,south,east,north`       | signed in: the stations drivers can see in a box         |
| GET           | `/map/route?from=&to=&mode=driving\|walking`     | signed in: directions, from an OSRM server               |
| GET           | `/cars/:id/nearby-stations?lat=&lng=`            | a driver: the nearest chargers that fit their car        |
| GET           | `/favorites`                                     | a driver: their saved stations                           |
| PUT, DELETE   | `/favorites/:stationId`                          | a driver: save or forget one                             |
| POST          | `/internal/station/:operation`                   | the booking and payment services, with the service key   |
| GET           | `/health`, `/ready`                              | alive; alive and connected to the database               |

## How it works with the other services

- **What drivers see.** Approved and unblocked stations whose owner is not blocked and has a live plan. Plans are the
  subscription service's; the list of owners with one is remembered for up to 10 minutes while it cannot be reached.
- **User service.** Owns accounts and cars. Asked who is signed in (so a block or an unapproved owner applies at once), for
  owners' names and phone numbers in the admin lists, and for a driver's car.
- **Notification service.** Owners are told of reviews and blocks. The outbox is kept on the station (`syncVersion`,
  `syncedVersion`, `noticed`): what is not delivered is sent again every few seconds, and shown once.
- **Booking service.** Reads which stations can be booked through `/internal/station/:operation`. It also serves the
  availability part of the map (`/map/stations/availability`), which depends on bookings.
- **Payment service.** Reads station figures for the admin dashboard the same way.

`OSRM_URL` defaults to the public demo server, which is for light use; run your own in production. It serves driving only,
so walking directions need `OSRM_WALKING_URL`.

## Data from the old server

Favorites, and stations saved before this service existed, are copied once from the old server's database. It only adds
what is missing, keeps deleted stations deleted and never writes to the source. Back up both databases first.

```sh
SOURCE_MONGODB_URI=mongodb://127.0.0.1:27017/evspot npm run import:server              # says what it would do
SOURCE_MONGODB_URI=mongodb://127.0.0.1:27017/evspot npm run import:server -- --apply   # does it
```
