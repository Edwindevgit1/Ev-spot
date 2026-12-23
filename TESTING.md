# Testing EV Spot

Three kinds of tests, each in its own place:

| Kind        | What it checks                                                                                                                           | Tools                                                   | Where                                                        |
| ----------- | ---------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------- | ------------------------------------------------------------ |
| Unit        | One function or service on its own: prices, slots, wallet rules, validation, tokens, roles. Repositories and outside services are mocks. | Vitest                                                  | `server/src/**/*.unit.test.ts`, `client/src/**/*.test.ts(x)` |
| Integration | The real Express app over HTTP against a real, throwaway MongoDB: routes, status codes, response shapes, database changes.               | Vitest + Supertest (newer files), `fetch` (older files) | `server/src/modules/<module>/*.test.ts`                      |
| End-to-end  | Whole journeys in a real browser: a driver signs up and books, an owner confirms and charges, an admin reviews.                          | Playwright                                              | `e2e/tests/*.spec.ts`                                        |

## Before you start

Integration and end-to-end tests need a **separate** MongoDB for tests on `127.0.0.1:27018` (the development database is on 27017):

```bash
mongod --port 27018 --dbpath /tmp/evspot-test-db   # or any throwaway data folder
```

Tests drop their database. They refuse to run unless the database name ends in `_test` and the host is this machine
(`server/src/test/testDatabase.ts`). No production credentials or data are ever needed.

## Commands

```bash
# Server (cd server)
npm test                  # unit + integration
npm run test:unit         # unit only, no database needed
npm run test:integration  # integration only
npm run test:coverage     # both, report in server/coverage/index.html
npm run test:watch        # re-run on save

# Client (cd client)
npm test                  # unit and component tests, no server needed
npm run test:coverage     # report in client/coverage/index.html

# Auth, user, notification and station services (cd into that service's folder)
npm test                  # unit + integration (needs the test MongoDB on 27018)

# Booking service (cd booking-service; run `npm ci` in ../server, ../wallet-service, ../payment-service and ../subscription-service first: its tests run them beside it)
npm test                  # unit + integration (needs the test MongoDB on 27018)

# Charging service (cd charging-service)
npm test                  # unit + integration (needs the test MongoDB on 27018)
npm run test:production   # builds it and starts it with production settings

# Wallet service (cd wallet-service; the server's tests run it beside them, so `npm ci` here before those)
npm test                  # unit + integration (needs the test MongoDB on 27018)
npm run test:production   # builds it and starts it with production settings

# Payment service (cd payment-service; run `npm ci` in ../server, ../wallet-service and ../subscription-service first. The server's tests run it beside them)
npm test                  # unit + integration (needs the test MongoDB on 27018); some tests kill a real server process
npm run test:production   # builds it and starts it with production settings

# Subscription service (cd subscription-service; the server's, booking and payment tests run it beside them, so `npm ci` here before those)
npm test                  # unit + integration (needs the test MongoDB on 27018)
npm run test:production   # builds it and starts it with production settings

# Chat service (cd chat-service)
npm test                  # unit + integration (needs the test MongoDB on 27018)
npm run test:production   # builds it and starts it with production settings

# Agent service (cd agent-service)
npm run setup             # first time only (Python 3.12)
npm test                  # pytest (the approval tests need the test MongoDB on 27018)
npm run test:llm          # opt-in: the evaluation cases against a real local Ollama model (not part of npm test)

# End-to-end (cd e2e)
npm install && npm run install:browsers   # first time only
npm test                  # starts its own servers (ports below), runs every journey
npm run test:headed       # watch it in a browser window
npm run report            # open the last HTML report
```

The end-to-end specs, in the order they run (one worker, one shared seeded database):

| Spec                              | Covers                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                  | Agent service                                                            |
| --------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------ |
| `01-user`, `02-owner`, `03-admin` | sign-up, profile, cars, wallet; owner stations and bookings; admin review, blocking, plans                                                                                                                                                                                                                                                                                                                                                                                                              | not used                                                                 |
| `04-charging`                     | the booking dialog, the ₹30 fee, owner confirmation, charging, energy payment, owner earnings                                                                                                                                                                                                                                                                                                                                                                                                           | not used                                                                 |
| `05-agent-map`                    | the assistant's chat, cards and map pins, error states, layouts                                                                                                                                                                                                                                                                                                                                                                                                                                         | replaced in the browser by `e2e/support/fakeAgent.ts` (captured answers) |
| `06-agent-booking`                | booking through the assistant: stations, slots, battery levels, review, Approve once, owner confirms, Reject, slot taken by another driver, quote changed, empty wallet, a lost booking answer, reload and conversation switch mid-approval, map card and My bookings                                                                                                                                                                                                                                   | **the real agent service**, with a scripted model                        |
| `07-booking-walkin-regression`    | the existing screens on their own: owner rejection, driver cancellation (refunds), a walk-in from request to payment                                                                                                                                                                                                                                                                                                                                                                                    | not used                                                                 |
| `08-agent-walk-in`                | walk-in through the assistant: review card (station, car, connector, price, recorded chargers, notices, countdown), typed yes/no/approve/reject/cancel never acts, Approve once (clicked twice) creates exactly one request and the map card, owner acceptance as a separate step, Reject creates nothing, a lost answer reconciled to one request, reload and conversation switch, expiry, changed price, connector no longer fits, station unavailable (owner blocked), a walk-in already in progress |
| `09-walkin-regression`            | the existing, non-agent walk-in screens: the owner declines with a reason, the driver cancels on the map (nothing charged, nothing left in progress)                                                                                                                                                                                                                                                                                                                                                    |
| `10-payment-ui`                   | Phase 7d: the driver pays a walk-in (charging info and source labels, the displayed amount sent), the owner corrects the energy (server-priced preview) while the driver, on the old amount, is told and charged nothing, an admin writes a stuck payment off, and role separation                                                                                                                                                                                                                      |
| `11-agent-slot-filters`           | charger and time-of-day filters: applied, kept by follow-ups, cleared, and the questions asked before any slots are read                                                                                                                                                                                                                                                                                                                                                                                | **the real agent service**, with a scripted model                        |
| `12-agent-multi-charger`          | a station with two chargers that fit the car and one that does not: choosing each, a "C2" that isn't listed, an answer given a message later, and a booking request for the second charger                                                                                                                                                                                                                                                                                                              | **the real agent service**, with a scripted model                        |
| `16-charger-progress`             | a walk-in measured by a charger: live progress for the driver and the owner, and the measured energy becoming the bill                                                                                                                                                                                                                                                                                                                                                                                  | not used                                                                 |

**Walk-in tests (`08`).** Real: the client, the EV Spot API and its database, and the unchanged agent service. Test doubles
(`agent-service/src/test/e2e_doubles.py`, controlled from `e2e/support/agentDoubles.ts`): the scripted model (it only picks the
station search; this is **not** a real-model evaluation), one walk-in answer lost or delayed on its way back to the agent
(`/__doubles/walk-in-fault`), a count of walk-in requests that reached EV Spot (`/__doubles/walk-ins-posted`), and "time passing":
`/__doubles/age-actions` moves open requests' approval deadlines into the past in the agent's throwaway database, so the 5-minute
expiry is tested without waiting. Stale-station, connector, price and already-active cases are caused through the real owner,
admin, car and map screens. Limits: chromium only (the project's one browser); a walk-in has one charger at the seeded station,
so "which charger" is not tested through the assistant (it never picks one); the owner's acceptance is done in the real owner
pages and the chat card is checked to stay "sent" (it is a record of what the driver sent, not live status).

**The test day.** Journeys that book or list slots use one day for the whole run, two days after it starts
(`e2e/support/testDay.ts`), so a run that crosses midnight in India keeps asking about the same day.

**No real language model runs in the end-to-end tests.** In `06` and `08` the agent service is the real one, unchanged; only its two
outside systems are test doubles (`agent-service/src/test/e2e_doubles.py`): a model that speaks the Ollama API and answers from a
script each test sets, and a transparent proxy to the test API that can lose or delay one booking answer (a lost response
after the booking was made). The real-model evaluation is separate (`npm run test:llm` in `agent-service`, needs Ollama).

Set `EVSPOT_SHOTS=<folder>` to save screenshots of each layout in `05`. To see the agent's logs during a run:
`E2E_AGENT_LOG_LEVEL=info`, and one line per proxied EV Spot call: `E2E_DOUBLES_LOG=1`.

These are full-browser runs with a software-rendered map: on a machine short of memory or CPU, map loads take longer and the
fixed waits in `05` can run out. If a spec fails on a timeout, check the machine's load before reading it as a regression.

## Payments and payouts (Phase 7)

The suites under `booking-service/src/modules/payment/` run against a throwaway MongoDB: `energyPayment.test.ts` (the crash matrix,
retries, concurrency, payouts and commission once), `stuckPayment.test.ts` (owner correction, admin write-off, races),
`staleAttempt.test.ts` (an attempt that stalls past its lease and then resumes), `paymentViews.test.ts` (owner and admin reads and
authorization) and `sessionStatus.test.ts` (the driver's payment and charging blocks). Crashes are simulated by throwing from the
engine's `afterStep` hook; "time passing" by giving the engine a later clock. No process is actually killed, and no test runs two
server processes.

## How the end-to-end tests stay safe

- Playwright starts its **own** servers, so your development servers (4001, 4002, 5173) are not used and can keep running:

  | Port       | Server                                                                                                                                                                                                              | Database                       |
  | ---------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------ |
  | 4101       | the real EV Spot app (`server/src/test/e2eServer.ts`)                                                                                                                                                               | `evspot_e2e_test`              |
  | 4102       | the real agent service (`agent-service/src/server.py`, `NODE_ENV=test`)                                                                                                                                             | `evspot_agent_e2e_test`        |
  | 4105       | the real auth service (`auth-service/`, a production build, `APP_ENV=test`)                                                                                                                                         | `evspot_auth_e2e_test`         |
  | 4107       | the real user service (`user-service/`, a production build)                                                                                                                                                         | `evspot_user_e2e_test`         |
  | 4108       | the real notification service (`notification-service/`, a production build)                                                                                                                                         | `evspot_notification_e2e_test` |
  | 4109       | the real station service (`station-service/`, a production build)                                                                                                                                                   | `evspot_station_e2e_test`      |
  | 4110       | the real booking service (`booking-service/`, a production build)                                                                                                                                                   | `evspot_booking_e2e_test`      |
  | 4111       | the real charging service (`charging-service/`, a production build)                                                                                                                                                 | `evspot_charging_e2e_test`     |
  | 4112       | the real wallet service (`wallet-service/`, a production build)                                                                                                                                                     | `evspot_wallet_e2e_test`       |
  | 4113       | the real payment service (`payment-service/`, a production build)                                                                                                                                                   | `evspot_payment_e2e_test`      |
  | 4114       | the real subscription service (`subscription-service/`, a production build)                                                                                                                                         | `evspot_subscription_e2e_test` |
  | 4115       | the real chat service (`chat-service/`, a production build)                                                                                                                                                         | `evspot_chat_e2e_test`         |
  | 4106       | a mail server that keeps the emailed codes (`server/src/test/mailSink.ts`)                                                                                                                                          | none                           |
  | 4103, 4104 | the agent's test doubles: EV Spot proxy and control routes, scripted model                                                                                                                                          | none                           |
  | 5273       | the client (Vite), `/api` to 4101, `/api/auth` to 4105, accounts to 4107, notifications to 4108, stations to 4109, bookings to 4110, wallets to 4112, plans to 4114, plan payments to 4113 and `/api/agent` to 4102 | none                           |

- The test API seeds known accounts (`e2e/support/seed.ts`: an admin, an owner, three drivers, one of them with an empty
  wallet) and resets them at the start of every run; the agent's test database is emptied at the same time.
- Emails stay in memory; the tests read the 6-digit codes from a test-only route that exists only in the test server.
- Wallet top-ups and subscription payments use the app's own test mode (`PAYMENTS_SIMULATED=true`, set for the wallet and payment services by the test setup and `e2e/playwright.config.ts`). No real payment is made.
- Every request to the internet is blocked or answered locally (`isolateFromInternet` in `e2e/support/fixtures.ts`):
  the map gets a blank basemap, geocoding returns nothing, and Google scripts never load.

## Writing a new test

- A rule with no database (a price, a date, a validation): a `*.unit.test.ts` next to the code. Mock the repository.
- An endpoint: an integration test with `setupIntegration("evspot_<name>_test")` from `server/src/test/integration.ts`.
  It gives you the app, `createAccount`, `signIn` (a Supertest agent that keeps cookies) and `lastEmailTo`.
- New business logic: write the failing test first (red), make it pass with the least code (green), then tidy up (refactor).
- A user journey across pages: a Playwright spec. Find elements the way a person does: by role and visible name.

## Code quality checks

Run from the repository root (`npm install` there once; it also turns on the Git hook):

| Command                                                                  | What it does                                                        |
| ------------------------------------------------------------------------ | ------------------------------------------------------------------- |
| `npm run lint` / `npm run lint:fix`                                      | ESLint over client, server and e2e. `lint:fix` repairs what it can. |
| `npm run format:check` / `npm run format`                                | Prettier: check formatting, or rewrite files to match.              |
| `npm run typecheck`                                                      | `tsc` for client, server and e2e, no output files.                  |
| `npm run check`                                                          | All three of the above: what CI's first job runs.                   |
| `npm test`, `test:unit`, `test:integration`, `test:coverage`, `test:e2e` | The test suites from the sections above.                            |

The same `lint`, `lint:fix`, `format`, `format:check` and `typecheck` scripts also exist inside `client/`, `server/` and `e2e/`.

**Before every commit** Husky runs lint-staged on the files you staged: ESLint (fixing what it can), then Prettier. A commit with
a remaining lint error is refused. The browser tests are never part of the hook. To skip it in an emergency: `git commit --no-verify`
(CI will still catch the problem).

**On every push and pull request** `.github/workflows/ci.yml` runs: lint + format + typecheck, unit tests (server, the services and client),
integration tests (against a throwaway MongoDB container), coverage reports (uploaded as an artifact), and, once those pass, the
Playwright end-to-end tests. It also builds the Docker images and smoke tests them. No real secrets are used. Publishing and
deployment happen in `release.yml`, described in [deploy/README.md](deploy/README.md).

Notes: ESLint uses its own TypeScript 6 (installed at the repo root) because `typescript-eslint` does not yet support the apps'
TypeScript 7; the apps themselves are untouched. Warnings (for example React's "impure function during render" advice) do not fail
the build; errors do.
