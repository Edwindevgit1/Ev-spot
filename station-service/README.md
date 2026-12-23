# station-service

EV Spot charging stations: owners add and manage their own, and admins review, block and unblock them. A Next.js app that
serves only an API, with the same layers as the other services. Its own database: `station_db`.

## Run it

```sh
npm install
cp .env.example .env     # JWT_ACCESS_SECRET must be the same as in the other services
npm run dev              # http://localhost:4006
```

The user service (4004) must be running: every signed-in request asks it who the account is. With the server (4001) down,
changes are saved and sent to it when it is back.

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
| GET           | `/health`, `/ready`                              | alive; alive and connected to the database               |

## How it works with the other services

- **Server.** Keeps a read-only copy of every station (`ev_stations`), and uses it for the map, availability, booking,
  walk-ins, favorites and the admin dashboard. Each change is sent to it (`POST /internal/stations/sync`) before the
  owner's or admin's request is answered. What it does not take is sent again every few seconds: the outbox is kept on the
  station itself (`syncVersion` / `syncedVersion`), and the server ignores anything older than what it has. A deleted
  station is hidden at once and removed once the server knows.
- **Owner notices.** The server writes them when its copy changes (approved, rejected, needs correction, blocked,
  unblocked), the same way it does for accounts.
- **User service.** Owns the accounts. Asked who is signed in (so a block or an unapproved owner applies at once), and for
  the owners' names and phone numbers in the admin lists.

## What is not here

- **Driver reads** (map search, availability, favorites, chargers for my car) are still the server's: they depend on the
  owner's subscription, which the server asks the subscription service about, and on bookings, which it keeps a copy of.
- **Stations saved before this service existed** stay only in the server's copy. They are not moved here, so their owner
  cannot edit them.
