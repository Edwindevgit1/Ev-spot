# user-service

EV Spot accounts: who a person is (name, email, phone), their role, a station owner's approval, and blocking. Also the
admin pages that list, block and approve accounts and grant admin rights. A Next.js app that serves only an API, with
the same layers as `auth-service/`. Its own database: `user_db`.

## Run it

```sh
npm install
cp .env.example .env     # JWT_ACCESS_SECRET must be the same as in auth-service/.env and server/.env
npm run dev              # http://localhost:4004
```

To use the app, run `server/` (4001), `auth-service/` (4003), `user-service/` (4004), `notification-service/` (4005), `station-service/` (4006) and
`client/` (5173). The web app
reaches this service through the gateway (`client/vite.config.ts` in development, `client/Caddyfile` in production).

| Command                                       | What it does                                                           |
| --------------------------------------------- | ---------------------------------------------------------------------- |
| `npm run build` then `npm start`              | the production server                                                  |
| `npm test`                                    | unit and integration tests (needs the throwaway MongoDB on port 27018) |
| `npm run superadmin:grant -- you@example.com` | makes an admin a super admin (`--revoke` takes it away)                |
| `npm run typecheck` / `npm run lint`          | types / ESLint                                                         |

Admins are created with `npm run admin:create` in `auth-service/`, which needs this service running.

## API

| Method | Path                                                                            | Who                                                               |
| ------ | ------------------------------------------------------------------------------- | ----------------------------------------------------------------- |
| GET    | `/user/profile`                                                                 | the signed-in person                                              |
| PATCH  | `/user/profile`                                                                 | name and phone; owners cannot remove their phone                  |
| GET    | `/admin/users`, `/admin/users/:id`, `/admin/owners`                             | admins                                                            |
| PATCH  | `/admin/users/:id/block`, `/unblock`                                            | admins; drivers and owners only                                   |
| PATCH  | `/admin/owners/:id/approve`, `/reject`, `/block`, `/unblock`                    | admins                                                            |
| PATCH  | `/admin/users/:id/make-admin`, `/admin/admins/:id/remove`, `/block`, `/unblock` | super admins                                                      |
| POST   | `/internal/users`                                                               | the auth service, with `x-evspot-service-key`: creates an account |
| GET    | `/internal/users/:id`                                                           | the auth service: one account, for every sign-in                  |
| GET    | `/health`, `/ready`                                                             | alive; alive and connected to the database                        |

A user's cars, bookings and wallet are still served by `server/`; stations are the
[station service](../station-service/README.md)'s.

## How it works with the other services

- **Station service.** Asks who is signed in, and reads several accounts at once (`GET /internal/users?ids=`) for the
  admin's station lists.
- **Auth service.** Keeps only how an account signs in (password, Google link, sessions) in `auth_db`, under the same id.
  It creates accounts here when an emailed code is entered, and reads the account here on every sign-in. This service
  asks it to end an account's sessions when it is blocked or loses admin rights, and whether an account has a password.
- **Server.** Keeps a read-only copy of every account (`user_accounts` in `evspot`), which it checks on every request. Each
  change here is sent to it (`POST /internal/accounts/sync`) before the admin is answered. The server turns changes into
  notifications: welcome, blocked, approved, made an admin.
- **Transactional outbox.** Every change adds 1 to the account's `syncVersion` in the same update, and `syncedVersion`
  records what the server has taken. Anything not taken (the server was down) is sent again every `SYNC_INTERVAL_MS`. The
  server ignores a version older than the one it has, so repeats and late arrivals change nothing. This needs no MongoDB
  transaction, because it is one document.

## What is not here yet

- **Cars** are still in `server/`, because bookings and walk-ins read them there.
- **Rate limits** are counted in memory, so run one instance until they move to the shared Redis.
- **A message broker** should replace the direct call to the server.
