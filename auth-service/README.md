# auth-service

Sign-up, login, emailed codes, Google sign-in, passwords and sessions, as a service of its own. The first one split out of
the old EV Spot server. A NestJS API with its own database, `auth_db`.

## Run it

```sh
npm install
cp .env.example .env     # JWT_ACCESS_SECRET must be the same as in the other services
npm run dev              # http://localhost:4003
```

The web app reaches it as `/api/auth/*` (`client/vite.config.ts` in development, `client/Caddyfile` in production), so
`auth-service/` (4003), `user-service/` (4004), `notification-service/` (4005, which sends the
emailed codes) and `client/` (5173) must all run to sign in.

| Command                              | What it does                                                           |
| ------------------------------------ | ---------------------------------------------------------------------- |
| `npm run build` then `npm start`     | the production server                                                  |
| `npm test`                           | unit and integration tests (needs the throwaway MongoDB on port 27018) |
| `npm run test:unit`                  | unit tests only, no database                                           |
| `npm run test:production`            | builds it and starts it with production settings (same MongoDB)        |
| `npm run admin:create`               | creates an admin (needs the user service running)                      |
| `npm run typecheck` / `npm run lint` | types / ESLint                                                         |

In development the API is described at <http://localhost:4003/docs>.

## Layout

| Folder                                                  | What is in it                                                                                                                          |
| ------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------- |
| `src/auth/`                                             | the controllers and their DTOs, `AuthService` (the rules), tokens, codes, password hashing, cookies, who is signed in, the service key |
| `src/accounts/`                                         | an account: its credentials from this database, the person from the user service                                                       |
| `src/pending-signups/`, `password-resets/`, `sessions/` | what waits for a code, and the signed-in devices: a domain class and its persistence                                                   |
| `src/clients/`                                          | the user service, and Google                                                                                                           |
| `src/mailer/`, `src/mail/`                              | sending through the notification service, and the emails themselves                                                                    |
| `src/config/`, `*/config/`                              | the environment, checked at startup                                                                                                    |
| `src/scripts/`                                          | the command that creates an admin                                                                                                      |
| `test/`                                                 | the whole app over HTTP                                                                                                                |

A service class asks an abstract repository or client (`sessions/infrastructure/persistence/session.repository.ts`); the
module says which class answers. Only `infrastructure/persistence/document/` knows MongoDB.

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
| POST   | `/internal/sessions/revoke`, GET `/internal/credentials/:id`               | For the user service only, with `x-evspot-service-key`. Not exposed by the gateway   |

## How it works with the other services

- **User service.** Owns the account (name, role, approval, block) in `user_db`. This service keeps only how it signs in
  (`auth_credentials`: email, password hash, Google id) under the same id, creates accounts there when an emailed code is
  entered, and reads the account there on every sign-in and `/auth/me`. While it is down, sign-in answers 503.
- **Access tokens.** This service signs them; the other services verify them with the same
  `JWT_ACCESS_SECRET` and read the account on every request, so a block or a role change applies at once.
- **Blocking an account.** The user service sets the block, then calls `/internal/sessions/revoke`. It also asks
  `/internal/credentials/:id` whether an account has a password.

## What is not separate yet

- **Rate limits** are counted in memory, so run one instance until they move to the shared Redis.
