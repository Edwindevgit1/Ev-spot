# server

The EV Spot backend, as **one monolithic app**: a single Express process, a single database connection, one `package.json`.
Features live side by side inside the same layers. Today there is one feature, `auth` (sign up, log in, refresh, log out, current user, admin sign-in).

```bash
cp .env.example .env     # then set JWT_ACCESS_SECRET (see the comment in the file)
npm install
npm run dev              # http://localhost:4001
npm test                 # needs MongoDB, see below
npm run build && npm start
```

Tests use `MONGODB_URI` (default `mongodb://127.0.0.1:27018/evspot_auth_test`) and **drop that database**.
Point it at a throwaway MongoDB, never at real data.

## Structure (follows the Save-Bite server pattern, one monolith)

```
src/
  server.ts            starts the HTTP server and the database (class ServerApp)
  app.ts               builds Express: middleware, routes, error handler (class App)
  config/              env.ts (validated, fails fast), db.ts (ConnectDB), jwt.ts, dependencies.ts (composition root)
  constants/           routes, messages, statusCode, errorCodes, cookies
  routes/              URL -> middleware chain -> controller method
  middlewares/         auth (authenticate, authorize), validate (Zod), rateLimit, error
  controllers/         HTTP only: read request, call service, set cookies, shape response
  services/            business rules; throw AppError; know nothing about HTTP
  repositories/        database access only; BaseRepository<T> + one per model
  interfaces/          contracts: repository/ and service/ (classes depend on these, not on each other)
  models/              Mongoose schemas and the IUser / ISession types
  dtos/ + mappers/     request/response shapes; controllers return DTOs, never documents
  validations/         Zod schemas ({ body, query, params })
  errors/AppError.ts   the one error type services throw
  utils/               ResponseHelper, catchAsync, logger, authCookies
  scripts/             create-admin
```

Request flow: `route -> middleware -> controller -> service -> repository -> model`.

SOLID, as the code applies it:
- **Single responsibility:** each layer does one job. Controllers do HTTP, services do business rules, repositories do database access.
- **Open/closed:** a feature is added by new files and a registration line, not by editing other features. Swapping an implementation means writing a new class behind an existing interface.
- **Liskov:** every implementation honours its interface (`IUserRepository`, `ITokenService`, `IPasswordHasher`, `IAuthService`, ...), so callers never check which one they got.
- **Interface segregation:** each interface names only what its caller needs; services depend on the interfaces, not on the concrete classes.
- **Dependency inversion:** every class receives its dependencies, and its configuration values, through its constructor. Nothing reads `env` or `jwtConfig` directly except the composition root.
- `config/dependencies.ts` is the only place that wires concrete classes and config together.

### Adding a feature (inside the monolith)

1. Model in `models/<name>/`, interface in `interfaces/repository/`, class in `repositories/<name>/` extending `BaseRepository`.
2. Service interface in `interfaces/service/`, implementation in `services/<name>/`.
3. DTOs in `dtos/`, mapper in `mappers/`, Zod schema in `validations/`.
4. Controller in `controllers/`, routes in `routes/`, path constants in `constants/routes.ts`.
5. Register it in `config/dependencies.ts` and mount the router in `app.ts`.

Everything runs in one process and shares one database connection, so there is no network call between features. Keep each feature's collections prefixed with its name (`auth_users`, `auth_sessions`).

## API

Every response is `{ success, message, data? }`. Errors are `{ success: false, message, code?, errors? }`.
`code` is a stable string (`EMAIL_TAKEN`, `INVALID_CREDENTIALS`, `VALIDATION`, ...). `errors` maps field names to messages.
Tokens travel only in httpOnly cookies, never in JSON.

| Method | Path | Notes |
|---|---|---|
| POST | `/auth/signup` | `{ name, email, password, role: "user" \| "owner" }`. Owners start `ownerStatus: "pending"`. |
| POST | `/auth/login` | `{ email, password }` |
| POST | `/auth/refresh` | Rotates the refresh token. Reuse of an old token revokes all sessions. |
| POST | `/auth/logout` | Revokes the session, clears cookies. |
| GET | `/auth/me` | Current user, needs the access cookie. |
| POST | `/auth/admin/login` | Only role `admin` gets a session. Anyone else gets the same `INVALID_CREDENTIALS` and no cookies. 5 attempts per 15 minutes. |
| GET | `/auth/admin/me` | 200 only for an admin. Re-reads the account, so a demoted admin loses access at once. 403 otherwise. |
| GET | `/health` | |

Data: collections `auth_users` and `auth_sessions` in MongoDB. Only the auth feature's repositories touch them.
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
