# auth-service

Sign-up, login, emailed codes, Google sign-in, passwords and sessions, as a service of its own. The first one split out of
`server/`. A Next.js app that serves only an API: every address is a `route.ts` in `src/app`.

## Run it

```sh
npm install
cp .env.example .env     # JWT_ACCESS_SECRET must be the same as in server/.env
npm run dev              # http://localhost:4003
```

The web app reaches it as `/api/auth/*` (`client/vite.config.ts` in development, `client/Caddyfile` in production), so
`server/` (4001), `auth-service/` (4003) and `client/` (5173) must all run to sign in.

| Command                              | What it does                                                           |
| ------------------------------------ | ---------------------------------------------------------------------- |
| `npm run build` then `npm start`     | the production server                                                  |
| `npm test`                           | unit and integration tests (needs the throwaway MongoDB on port 27018) |
| `npm run test:unit`                  | unit tests only, no database                                           |
| `npm run typecheck` / `npm run lint` | types / ESLint                                                         |

## Structure

The layers of Save-Bite's server. Next.js folders take the place of its `routes/`.

```
src/
  instrumentation.ts     runs once at startup: checks the environment, connects to MongoDB, builds the indexes
  app/                   one folder per address, e.g. app/auth/login/route.ts
  config/                env (validated), db, dependencies (composition root: the only place that wires classes together)
  constants/             messages, error codes, status codes, cookies, routes
  controllers/           HTTP only: read the request, call a service, shape the response
  services/              business rules; they know nothing about HTTP
  repositories/          database access only
  interfaces/            contracts for repositories and services
  models/                Mongoose schemas
  dtos/ mappers/         request and response shapes; documents are never returned
  validations/           Zod schemas
  middlewares/           auth, internal service key, rate limit, validate, error
  utils/                 routeHandler (runs the middlewares, then the controller), cookies, logger
  test/                  tests and their setup
```

A route says which middlewares it needs, and which controller answers:

```ts
export const POST = route((d) => d.authController.login, { rateLimit: { name: "login", limit: 10, windowMs: 15 * 60_000 }, schema: loginSchema });
```

## API

Every answer is `{ success, message, data? }`, errors `{ success: false, message, code, errors? }`.

| Method | Path                                                                       | Notes                                                                                |
| ------ | -------------------------------------------------------------------------- | ------------------------------------------------------------------------------------ |
| POST   | `/auth/signup`                                                             | Stores the sign-up as pending and emails a code. No account and no session yet       |
| POST   | `/auth/verify-email`                                                       | Creates the account. Five wrong guesses lock the code                                |
| POST   | `/auth/resend-code`                                                        | At most one every 30 seconds. Says nothing about unknown emails                      |
| POST   | `/auth/login`, `/auth/admin/login`                                         | Sets the session cookies. Admins can only use the second                             |
| POST   | `/auth/google`, `/auth/google/signup`                                      | With an access token from the Google button                                          |
| POST   | `/auth/refresh`                                                            | Replaces the refresh token. An old one used again ends every session of that account |
| POST   | `/auth/logout`                                                             | Ends this session only                                                               |
| GET    | `/auth/me`, `/auth/admin/me`                                               | The signed-in account. The agent service verifies drivers with the first             |
| POST   | `/auth/forgot-password`, `/auth/verify-reset-code`, `/auth/reset-password` | The three steps of a reset. Ends every session                                       |
| POST   | `/auth/set-password/code`, `/auth/set-password`, `/auth/change-password`   | Signed in                                                                            |
| GET    | `/health`, `/ready`                                                        | Alive; alive and connected to the database                                           |
| POST   | `/internal/sessions/revoke`                                                | For `server/` only, with `x-evspot-service-key`. Not exposed by the gateway          |

## How it works with the server

- **Access tokens.** This service signs them, the server verifies them with the same `JWT_ACCESS_SECRET` and reads the
  account on every request, so a block or a role change applies at once.
- **Blocking an account.** The server sets the block, then calls `/internal/sessions/revoke`.
- **A new account.** This service calls the server's `/internal/accounts/created`, which sends the welcome notification. If
  the server is down the account is still created, without a welcome. An event on a message broker should replace this call.

## What is not separate yet

- **The database.** Both use `evspot`. This service owns `auth_sessions`, `auth_pending_signups` and
  `auth_password_resets`. `auth_users` is shared: it also holds the profile, role, approval and block, which the server's
  admin, station and booking code reads. It is split when the User service is built. Until then
  `src/models/user/user.model.ts` and the server's copy must stay the same.
- **Rate limits** are counted in memory, so run one instance until they move to the shared Redis.
- **Emails** are sent from here until there is a Notification service.
- `npm run admin:create` is still in `server/`, beside the other admin scripts.
