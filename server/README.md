# server

The EV Spot backend, as a **modular monolith**: a single Express process, a single database connection, one `package.json`.
Each business module owns its own routes, controllers, services, repositories and models. Modules talk to each other only through their public entry point, never by importing another module's internal files.

| Module          | Responsibilities                                   | Status                                                                                                              |
| --------------- | -------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------- |
| `auth`          | Registration, login, JWT, OTP                      | Built: sign up with an emailed 6-digit code, verify, resend, log in, refresh, log out, current user, admin sign-in  |
| `users`         | Profiles, account details, roles                   | Planned (the `User` model is still in `auth`)                                                                       |
| `stations`      | Station details, chargers, pricing, availability   | Planned                                                                                                             |
| `discovery`     | Nearby search, distance, filters                   | Planned                                                                                                             |
| `favorites`     | Saved stations                                     | Planned                                                                                                             |
| `booking`       | Booking requests, reservation status, cancellation | Planned                                                                                                             |
| `reviews`       | Ratings and feedback                               | Planned                                                                                                             |
| `admin`         | Approvals and management                           | Planned                                                                                                             |
| `notifications` | Booking updates, OTP emails, alerts                | Built: verification code emails (SMTP, or printed to the terminal in development). Booking and other alerts planned |

Planned modules get their folder when their first file is written, so the tree only shows what exists.

```bash
cp .env.example .env     # then set JWT_ACCESS_SECRET (see the comment in the file)
npm install
npm run dev              # http://localhost:4001
npm test                 # unit + integration tests; integration needs MongoDB, see below
npm run build && npm start
```

Integration tests use a throwaway MongoDB on `127.0.0.1:27018`, one database per test file (`evspot_<module>_test`), and **drop that database**.
Point `MONGODB_URI` only at a throwaway MongoDB, never at real data: the test setup refuses any database whose name does not end in `_test`, and any non-local host.
See [../TESTING.md](../TESTING.md) for unit, integration, coverage and end-to-end commands.

## Deploying

Automated deployment with Docker and GitHub Actions is described in [../deploy/README.md](../deploy/README.md).

There is no payment gateway, so in production nobody can add money: leave `PAYMENTS_SIMULATED` and
`PAYMENT_GATEWAY_SECRET` unset. Balances already in wallets can still be spent.

1. **Environment.** `NODE_ENV=production`, `MONGODB_URI`, `JWT_ACCESS_SECRET`, `CLIENT_URL` (the exact web origin),
   `SMTP_HOST` and its settings, `AGENT_SERVICE_KEY` (the same value for the agent service), and `TRUST_PROXY` if the proxies
   differ from one hop. See `.env.example`.
2. **Build** from a clean checkout: `npm ci && npm run build` here (the build empties `dist/` first and leaves tests and test
   helpers out), and in `client/` and `agent-service/`.
3. **Proxy.** Serve the client build and the APIs on one origin: `/api/agent/*` to the agent service and `/api/*` to this
   server, both with the prefix removed (as `client/vite.config.ts` does in development).
4. **Back up the database**, then **stop every old server before starting a new one** (see "Rolling out" in
   [PAYMENT-DESIGN.md](../PAYMENT-DESIGN.md)).
5. **Start** with `npm start`. The indexes are built at start-up; see below. If it exits, read the message before going on.
6. **Recover missing revenue**, once: `node dist/scripts/recover-revenue.js` lists what it would add, and with `--apply` adds
   it.
7. **Reconcile**: `node dist/scripts/reconcile.js --require-read-only` with a read-only database user
   ([how](../PAYMENT-DESIGN.md#running-it-against-production)).

### Required indexes

The server creates what is missing and drops nothing, except on `bookings`, whose indexes it makes match the schema.

| Collection                | Unique index                                                        |
| ------------------------- | ------------------------------------------------------------------- |
| `wallets`                 | `userId`                                                            |
| `wallet_transactions`     | `userId, type, requestKey` (lines with a key)                       |
| `subscription_plans`      | `planType`                                                          |
| `owner_subscriptions`     | `ownerId` once for `active` and once for `pending`                  |
| `subscription_payments`   | `providerOrderId`; `providerPaymentId` (sparse)                     |
| `revenue_entries`         | `paymentId`                                                         |
| `commission_transactions` | `bookingId`                                                         |
| `gateway_capture_reviews` | `orderId, providerPaymentId, reason`                                |
| `gateway_payment_claims`  | `providerPaymentId`                                                 |
| `walk_in_sessions`        | `userId, clientRequestId` (checked); one active walk-in and charger |

The server **does not start** if a unique index in the first nine rows, or the walk-in request key, cannot be built as
declared, which is what existing duplicates cause. To look for them before deploying, per index:

```js
db.revenue_entries.aggregate([{ $group: { _id: "$paymentId", n: { $sum: 1 } } }, { $match: { n: { $gt: 1 } } }]);
```

Repeat with that row's fields (and its condition as a first `$match`). Do not delete financial records to make an index
build; find out why they are there. Booking and energy-payment index problems are only logged, so read the start-up log.

## Structure

```
src/
  server.ts              starts the HTTP server and the database (class ServerApp)
  app.ts                 builds Express: mounts each module's routes, error handler (class App)
  shared/                code used by more than one module
    config/              env.ts (validated, fails fast), db.ts (ConnectDB), jwt.ts, dependencies.ts (composition root)
    constants/           routes, messages, statusCode, errorCodes, cookies
    middlewares/         authenticate / authorize, validate (Zod), rateLimit, error
    errors/AppError.ts   the one error type services throw
    interfaces/          shared response contracts (IApiResponse)
    types/               Express Request augmentation, AuthRequest
    utils/               ResponseHelper, catchAsync, logger, authCookies
  modules/
    auth/                one module, same inner layers for every module:
      routes/            URL -> middleware chain -> controller method
      controllers/      HTTP only: read request, call service, set cookies, shape response
      services/         business rules; throw AppError; know nothing about HTTP
      repositories/     database access only; BaseRepository<T> + one per model
      interfaces/       contracts: repository/ and service/ (classes depend on these, not on each other)
      models/           Mongoose schemas and the IUser / ISession types
      dtos/ + mappers/  request/response shapes; controllers return DTOs, never documents
      validations/      Zod schemas ({ body, query, params })
      auth.test.ts      the module's integration tests (*.unit.test.ts: its unit tests)
  scripts/               create-admin (runs outside the HTTP server)
```

Request flow inside a module: `route -> middleware -> controller -> service -> repository -> model`.

SOLID, as the code applies it:

- **Single responsibility:** each layer does one job. Controllers do HTTP, services do business rules, repositories do database access.
- **Open/closed:** a feature is added by new files and a registration line, not by editing other features. Swapping an implementation means writing a new class behind an existing interface.
- **Liskov:** every implementation honours its interface (`IUserRepository`, `ITokenService`, `IPasswordHasher`, `IAuthService`, ...), so callers never check which one they got.
- **Interface segregation:** each interface names only what its caller needs; services depend on the interfaces, not on the concrete classes.
- **Dependency inversion:** every class receives its dependencies, and its configuration values, through its constructor. Nothing reads `env` or `jwtConfig` directly except the composition root.
- `shared/config/dependencies.ts` is the only place that wires concrete classes and config together.

### Adding a module

1. Create `src/modules/<name>/` with the same inner folders as `auth`: `models/`, `interfaces/repository/`, `repositories/` (extending `BaseRepository`), `interfaces/service/`, `services/`, `dtos/`, `mappers/`, `validations/`, `controllers/`, `routes/`.
2. Add the module's wiring to `shared/config/dependencies.ts`.
3. Mount its router in `app.ts`, and add its path constants to `shared/constants/routes.ts`.
4. Other modules use it only through its public entry point, never by importing its internal files.

Everything runs in one process and shares one database connection, so there is no network call between modules. Keep each module's collections prefixed with its name (`auth_users`, `auth_sessions`).

## API

Every response is `{ success, message, data? }`. Errors are `{ success: false, message, code?, errors? }`.
`code` is a stable string (`EMAIL_TAKEN`, `INVALID_CREDENTIALS`, `VALIDATION`, ...). `errors` maps field names to messages.
Tokens travel only in httpOnly cookies, never in JSON.

| Method | Path                 | Notes                                                                                                                                                                                                                                                  |
| ------ | -------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| POST   | `/auth/signup`       | `{ name, email, password, role: "user" \| "owner" }`. Stores the sign-up as pending (no account yet) and emails a code. Returns `{ email }`, no session. The account is created when the code is verified; owners then start `ownerStatus: "pending"`. |
| POST   | `/auth/verify-email` | `{ email, code }`. The 6-digit code, valid 10 minutes, 5 wrong guesses lock it. Returns no session.                                                                                                                                                    |
| POST   | `/auth/resend-code`  | `{ email }`. New code. At most one every 30 seconds (`RESEND_COOLDOWN`). Silent for unknown or verified emails.                                                                                                                                        |
| POST   | `/auth/login`        | `{ email, password }`. Until the code is verified there is no account, so this returns 401 `INVALID_CREDENTIALS`, and no cookies.                                                                                                                      |
| POST   | `/auth/refresh`      | Rotates the refresh token. Reuse of an old token revokes all sessions.                                                                                                                                                                                 |
| POST   | `/auth/logout`       | Revokes the session, clears cookies.                                                                                                                                                                                                                   |
| GET    | `/auth/me`           | Current user, needs the access cookie.                                                                                                                                                                                                                 |
| POST   | `/auth/admin/login`  | Only role `admin` gets a session. Anyone else gets the same `INVALID_CREDENTIALS` and no cookies. 5 attempts per 15 minutes.                                                                                                                           |
| GET    | `/auth/admin/me`     | 200 only for an admin. Re-reads the account, so a demoted admin loses access at once. 403 otherwise.                                                                                                                                                   |
| GET    | `/health`            |                                                                                                                                                                                                                                                        |

Data: collections `auth_users` and `auth_sessions` in MongoDB. Only the auth feature's repositories touch them.
Email: codes go out through SMTP (`SMTP_HOST` and related variables, required in production). In development, when `SMTP_HOST` is empty, the mail is printed to the terminal instead.
Tokens: 15-minute JWT access cookie (`ev_access`) and 7-day opaque refresh cookie (`ev_refresh`, only its SHA-256 is stored).
`/health` answers `{ data: { service: "ev-spot-server", status: "ok" } }`.

## Creating an admin

Admins cannot sign up through the API. Create one with the script, using values you choose:

```bash
ADMIN_EMAIL=you@example.com ADMIN_NAME="Your Name" ADMIN_PASSWORD='a long passphrase' npm run admin:create
```

The password needs 12 to 72 bytes. The script refuses an email that already exists and never changes an existing account.

## Deliberate differences from Save-Bite

Same structure, fixed weaknesses: CORS allows only `CLIENT_URL` origins (Save-Bite allows all), cookies are `Secure` in production, unexpected errors return a generic message instead of the raw one, login never reveals whether an email exists, sign-in is rate limited, password hashes are excluded from queries by default, refresh tokens rotate with theft detection, and there are tests.
