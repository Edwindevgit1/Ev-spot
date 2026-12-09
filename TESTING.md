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

# End-to-end (cd e2e)
npm install && npm run install:browsers   # first time only
npm test                  # starts its own API (port 4101) and web app (port 5273), runs every journey
npm run test:headed       # watch it in a browser window
npm run report            # open the last HTML report
```

## How the end-to-end tests stay safe

- Playwright starts its **own** servers: the real app on port 4101 against the `evspot_e2e_test` database
  (`server/src/test/e2eServer.ts`), and the client on port 5273 proxied to it. Your development servers on 4001 and 5173
  are not used, and can keep running.
- The test API seeds known accounts (`e2e/support/seed.ts`) and resets them at the start of every run.
- Emails stay in memory; the tests read the 6-digit codes from a test-only route that exists only in the test server.
- Wallet top-ups and subscription payments use the app's own test mode. No real payment is made.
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

**On every push and pull request** `.github/workflows/ci.yml` runs: lint + format + typecheck, unit tests (server and client),
integration tests (against a throwaway MongoDB container), coverage reports (uploaded as an artifact), and, once those pass, the
Playwright end-to-end tests. Nothing is deployed and no real secrets are used.

Notes: ESLint uses its own TypeScript 6 (installed at the repo root) because `typescript-eslint` does not yet support the apps'
TypeScript 7; the apps themselves are untouched. Warnings (for example React's "impure function during render" advice) do not fail
the build; errors do.
