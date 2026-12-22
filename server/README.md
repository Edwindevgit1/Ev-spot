# server

The EV Spot backend, as a **modular monolith**: a single Express process, a single database connection, one `package.json`.
Each business module owns its own routes, controllers, services, repositories and models. Modules talk to each other only through their public entry point, never by importing another module's internal files.

| Module          | Responsibilities                                   | Status                                                                                                                |
| --------------- | -------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------- |
| `auth`          | Checking sessions                                  | Signing in is its own service, [auth-service](../auth-service/README.md). What is left verifies its tokens            |
| `users`         | Profiles, account details, roles                   | Its own service, [user-service](../user-service/README.md). This server keeps a read-only copy of each account        |
| `stations`      | Station details, chargers, pricing, availability   | Managing them is its own service, [station-service](../station-service/README.md). This server keeps a read-only copy |
| `discovery`     | Nearby search, distance, filters                   | Planned                                                                                                               |
| `favorites`     | Saved stations                                     | Planned                                                                                                               |
| `booking`       | Booking requests, reservation status, cancellation | Its own service, [booking-service](../booking-service/README.md). This server keeps a read-only copy                  |
| `reviews`       | Ratings and feedback                               | Planned                                                                                                               |
| `admin`         | Approvals and management                           | Planned                                                                                                               |
| `notifications` | Booking updates, OTP emails, alerts                | Built: verification code emails (SMTP, or printed to the terminal in development). Booking and other alerts planned   |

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

Balances and their history are kept by the [wallet service](../wallet-service/README.md), which this server asks
(`WALLET_SERVICE_URL`). While it is down, what needs money answers 503 and unfinished plan payments are finished later.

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
   ([how](../PAYMENT-DESIGN.md#running-it-against-production)). `WALLET_MONGODB_URI` names the wallet service's database.

### Required indexes

The server creates what is missing and drops nothing, except on `bookings`, whose indexes it makes match the schema.

| Collection                | Unique index                                       |
| ------------------------- | -------------------------------------------------- |
| `subscription_plans`      | `planType`                                         |
| `owner_subscriptions`     | `ownerId` once for `active` and once for `pending` |
| `subscription_payments`   | `providerOrderId`; `providerPaymentId` (sparse)    |
| `revenue_entries`         | `paymentId`                                        |
| `commission_transactions` | `bookingId`                                        |
| `gateway_capture_reviews` | `orderId, providerPaymentId, reason`               |
| `gateway_payment_claims`  | `providerPaymentId`                                |

The server **does not start** if one of these cannot be built as declared, which is what existing duplicates cause. To look for them before deploying, per index:

```js
db.revenue_entries.aggregate([{ $group: { _id: "$paymentId", n: { $sum: 1 } } }, { $match: { n: { $gt: 1 } } }]);
```

Repeat with that row's fields (and its condition as a first `$match`). Do not delete financial records to make an index
build; find out why they are there.

`bookings`, `walk_in_sessions` and `ev_stations` are read-only copies of other services' records and have no unique indexes
here. **Moving an existing deployment to the booking service:** stop the old server, start the new server and the booking
service, then bring the earlier bookings over once ([how](../booking-service/README.md#bookings-made-before-this-service-existed)).

## Structure

```
src/
  server.ts              starts the HTTP server and the database (class ServerApp)
  app.ts                 builds Express: mounts each module's routes, error handler (class App)
  shared/                code used by more than one module
    config/              env.ts (validated, fails fast), db.ts (ConnectDB), dependencies.ts (composition root)
    constants/           routes, messages, statusCode, errorCodes, cookies
    middlewares/         authenticate / authorize, validate (Zod), rateLimit, internalService, error
    errors/AppError.ts   the one error type services throw
    interfaces/          shared response contracts (IApiResponse)
    types/               Express Request augmentation, AuthRequest
    utils/               ResponseHelper, catchAsync, logger
  modules/
    booking/             one module, same inner layers for every module:
      routes/            URL -> middleware chain -> controller method
      controllers/      HTTP only: read request, call service, shape response
      services/         business rules; throw AppError; know nothing about HTTP
      repositories/     database access only; BaseRepository<T> + one per model
      interfaces/       contracts: repository/ and service/ (classes depend on these, not on each other)
      models/           Mongoose schemas and their types
      dtos/ + mappers/  request/response shapes; controllers return DTOs, never documents
      validations/      Zod schemas ({ body, query, params })
      booking.test.ts   the module's integration tests (*.unit.test.ts: its unit tests)
  scripts/               create-admin (runs outside the HTTP server)
```

Request flow inside a module: `route -> middleware -> controller -> service -> repository -> model`.

SOLID, as the code applies it:

- **Single responsibility:** each layer does one job. Controllers do HTTP, services do business rules, repositories do database access.
- **Open/closed:** a feature is added by new files and a registration line, not by editing other features. Swapping an implementation means writing a new class behind an existing interface.
- **Liskov:** every implementation honours its interface (`IUserRepository`, `ITokenService`, `IAdminService`, ...), so callers never check which one they got.
- **Interface segregation:** each interface names only what its caller needs; services depend on the interfaces, not on the concrete classes.
- **Dependency inversion:** every class receives its dependencies, and its configuration values, through its constructor. Nothing reads `env` directly except the composition root.
- `shared/config/dependencies.ts` is the only place that wires concrete classes and config together.

### Adding a module

1. Create `src/modules/<name>/` with the same inner folders as `station`: `models/`, `interfaces/repository/`, `repositories/` (extending `BaseRepository`), `interfaces/service/`, `services/`, `dtos/`, `mappers/`, `validations/`, `controllers/`, `routes/`.
2. Add the module's wiring to `shared/config/dependencies.ts`.
3. Mount its router in `app.ts`, and add its path constants to `shared/constants/routes.ts`.
4. Other modules use it only through its public entry point, never by importing its internal files.

The modules here run in one process and share one database connection, so there is no network call between them. Signing in is the exception: it is a service of its own ([auth-service](../auth-service/README.md)). Keep each module's collections prefixed with its name (`user_cars`, `user_notifications`).

## API

Every response is `{ success, message, data? }`. Errors are `{ success: false, message, code?, errors? }`.
`code` is a stable string (`UNAUTHENTICATED`, `SLOT_TAKEN`, `VALIDATION`, ...). `errors` maps field names to messages.
Tokens travel only in httpOnly cookies, never in JSON.

| Method | Path                        | Notes                                                                                                                     |
| ------ | --------------------------- | ------------------------------------------------------------------------------------------------------------------------- |
| GET    | `/health`                   |                                                                                                                           |
| POST   | `/internal/accounts/sync`   | For the user service only, with `x-evspot-service-key`. Updates the account copy and notifies. Not exposed by the gateway |
| POST   | `/internal/core/:operation` | For the booking service only, with the same header: one commission, car or station operation, or due fee holds            |
| POST   | `/internal/sessions/sync`   | For the booking service only: keeps the copy of bookings and walk-ins                                                     |

Sign-up, login, emails and tokens are the auth service's; accounts, profiles, approvals and blocks are the user service's.
This server verifies the access tokens (`JWT_ACCESS_SECRET`, the same value everywhere) and reads its copy of the account
(`user_accounts`, kept up to date by the user service) on every request.
`/health` answers `{ data: { service: "ev-spot-server", status: "ok" } }`.

## Creating an admin

Admins cannot sign up through the API. Create one with `npm run admin:create` in `auth-service/` (see its README), and make
them a super admin with `npm run superadmin:grant` in `user-service/`.

## Deliberate differences from Save-Bite

Same structure, fixed weaknesses: CORS allows only `CLIENT_URL` origins (Save-Bite allows all), unexpected errors return a generic message instead of the raw one, password hashes are excluded from queries by default, and there are tests. The auth service adds its own: `Secure` cookies, a login that never reveals whether an email exists, rate limits, and refresh tokens that rotate with theft detection.
