# user-service

EV Spot accounts: who a person is (name, email, phone), their role, a station owner's approval, blocking, and drivers'
cars. Also the admin pages that list, block and approve accounts and grant admin rights. A NestJS
API with its own database, `user_db`.

## Run it

```sh
npm install
cp .env.example .env     # JWT_ACCESS_SECRET must be the same as in the other services
npm run dev              # http://localhost:4004
```

To use the app, run the services and `client/` (5173). The web app reaches this service through the gateway
(`client/vite.config.ts` in development, `client/Caddyfile` in production).

| Command                                       | What it does                                                           |
| --------------------------------------------- | ---------------------------------------------------------------------- |
| `npm run build` then `npm start`              | the production server                                                  |
| `npm test`                                    | unit and integration tests (needs the throwaway MongoDB on port 27018) |
| `npm run test:production`                     | builds it and starts it with production settings (same MongoDB)        |
| `npm run superadmin:grant -- you@example.com` | makes an admin a super admin (`--revoke` takes it away)                |
| `npm run typecheck` / `npm run lint`          | types / ESLint                                                         |

Admins are created with `npm run admin:create` in `auth-service/`, which needs this service running.

In development the API is described at <http://localhost:4004/docs>.

## Layout

| Folder                               | What is in it                                                                                       |
| ------------------------------------ | --------------------------------------------------------------------------------------------------- |
| `src/users/`                         | accounts: profile, admin and internal controllers, their services, DTOs, the domain and persistence |
| `src/cars/`                          | drivers' cars, in the same shape                                                                    |
| `src/account-notices/`               | telling people about changes to their account, and the timer that sends again                       |
| `src/clients/`                       | the auth and notification services                                                                  |
| `src/notices/`                       | RabbitMQ, for the notices                                                                           |
| `src/auth/`, `roles/`                | who is signed in, their role, super admins, the service key                                         |
| `src/config/`, `*/config/`           | the environment, checked at startup                                                                 |
| `src/legacy-import/`, `src/scripts/` | the import from the old server, and the commands                                                    |
| `test/`                              | the whole app over HTTP                                                                             |

A service class asks an abstract repository or client (`users/infrastructure/persistence/user.repository.ts`); the module
says which class answers. Only `infrastructure/persistence/document/` knows MongoDB.

## API

| Method        | Path                                                                            | Who                                                               |
| ------------- | ------------------------------------------------------------------------------- | ----------------------------------------------------------------- |
| GET           | `/user/profile`                                                                 | the signed-in person                                              |
| PATCH         | `/user/profile`                                                                 | name and phone; owners cannot remove their phone                  |
| GET           | `/admin/users`, `/admin/users/:id`, `/admin/owners`                             | admins                                                            |
| PATCH         | `/admin/users/:id/block`, `/unblock`                                            | admins; drivers and owners only                                   |
| PATCH         | `/admin/owners/:id/approve`, `/reject`, `/block`, `/unblock`                    | admins                                                            |
| PATCH         | `/admin/users/:id/make-admin`, `/admin/admins/:id/remove`, `/block`, `/unblock` | super admins                                                      |
| POST          | `/internal/users`                                                               | the auth service, with `x-evspot-service-key`: creates an account |
| GET           | `/internal/users/:id`                                                           | the auth service: one account, for every sign-in                  |
| GET, POST     | `/cars`                                                                         | a driver: their own cars (at most 10)                             |
| PATCH, DELETE | `/cars/:id`                                                                     | that driver                                                       |
| GET           | `/admin/users/:id/cars`                                                         | admins                                                            |
| GET           | `/internal/users?ids=`, `?role=owner`                                           | other services: several accounts, every owner                     |
| GET           | `/internal/users/:id/cars/:carId`                                               | the station and booking services: one car, if it is that driver's |
| GET           | `/internal/users/overview?since=`                                               | the payment service: account figures for the admin dashboard      |
| GET           | `/health`, `/ready`                                                             | alive; alive and connected to the database                        |

## How it works with the other services

- **Auth service.** Keeps only how an account signs in (password, Google link, sessions) in `auth_db`, under the same id.
  It creates accounts here when an emailed code is entered, and reads the account here on every sign-in. This service
  asks it to end an account's sessions when it is blocked or loses admin rights, and whether an account has a password.
- **Station service.** Asks who is signed in, reads several accounts at once for the admin's station lists, and reads a
  driver's car to find chargers that fit it.
- **Notification service.** Is told what people should hear about their account: welcome, blocked, approved, made an
  admin. Every change adds 1 to the account's `syncVersion` in the same update, and `syncedVersion` with `noticed` records
  what the person has been told. Anything not delivered is sent again every `SYNC_INTERVAL_MS`, under the same key, so it
  is shown once. This needs no MongoDB transaction, because it is one document.

## Data from the old server

Cars saved before this service took them over, and notices the old server had not handed on, are copied once from its
database. It only adds what is missing and never writes to the source. Back up both databases first, and have the
notification service running.

```sh
SOURCE_MONGODB_URI=mongodb://127.0.0.1:27017/evspot npm run import:server              # says what it would do
SOURCE_MONGODB_URI=mongodb://127.0.0.1:27017/evspot npm run import:server -- --apply   # does it
```

## Limits

- **Rate limits** are counted in memory, so run one instance until they move to a shared store.
