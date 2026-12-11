# Agent service fixtures

Each file is one real HTTP exchange with the agent service: `request` (method, path, body, as the client sends it), `status`
and `body`. They are captured, not written by hand, so the client's schemas are checked against what the service really
sends.

## How they were made

The real agent-service ran (express app, driver authentication, conversation service, orchestrator, tools, card builder,
DTO mappers) over real HTTP against a throwaway MongoDB. Only the two outside systems were replaced: the language model
(a scripted one that picks the tools) and EV Spot's data API (the agent test suite's fake data: three stations, one car,
and a booking side that behaves like the EV Spot server's: quote, wallet, and `POST /bookings` with one booking per request key).
So the shapes, status codes and error envelopes are the service's own; the station names and numbers are test data.

Regenerate them with one command (below). Conversation ids and timestamps come from the real run, so they change each time;
the tests do not depend on them.

## Files

| File                                                                                         | What it shows                                                                                                                                                                                                        |
| -------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `conversation-create`, `conversation-list`, `conversation-get`, `conversation-delete`        | the conversation endpoints (`get` is a 25-message history with every card type)                                                                                                                                      |
| `turn-stations`, `turn-stations-cheapest`                                                    | station search cards (numbered list)                                                                                                                                                                                 |
| `turn-stations-unmet`                                                                        | nothing matched: the closest alternatives, with `unmet` set                                                                                                                                                          |
| `turn-stations-replayed`                                                                     | the same send again: the stored answer, `replayed: true`                                                                                                                                                             |
| `turn-availability`, `turn-slots`, `turn-comparison`, `turn-vehicle`                         | the other cards                                                                                                                                                                                                      |
| `turn-comparison-partial`                                                                    | a comparison with a station EV Spot no longer lists (a row without a name), answered with fixed wording                                                                                                              |
| `turn-vehicle-required`, `turn-location-required`                                            | the driver must act first                                                                                                                                                                                            |
| `turn-clarification-stale`                                                                   | `outcome: "clarification"`: a reference to an out-of-date list, no cards                                                                                                                                             |
| `turn-conversational`                                                                        | a greeting, no cards                                                                                                                                                                                                 |
| `action-propose`, `action-propose-low-balance`                                               | a booking request prepared for review (`POST booking-proposals`, 201); the second with a wallet that does not cover the fee                                                                                          |
| `action-approve`, `action-approve-replayed`                                                  | Approve: the booking request sent (`succeeded`, EV Spot's `pending`), and the same approval again (`replayed: true`)                                                                                                 |
| `action-approve-insufficient`, `action-approve-slot-taken`, `action-approve-details-changed` | Approve refused before anything was sent: wallet short (`failed_before_create`), slot gone or details changed (`stale`)                                                                                              |
| `action-approve-unknown`                                                                     | the answer to `POST /bookings` was lost after EV Spot made the booking: `outcome_unknown`                                                                                                                            |
| `action-reject`                                                                              | Reject (`rejected`)                                                                                                                                                                                                  |
| `conversation-get-actions`, `conversation-get-superseded-expired`                            | a conversation read with its requests: the unknown outcome reconciled to `succeeded`, the finished ones, a superseded one and one past its deadline (`expired`)                                                      |
| `error-*`                                                                                    | the real error envelopes: validation (400), `selectedStationId: null` rejected (400), unauthenticated (401), not found (404), busy (409), closed (409), rate limited (429), model unavailable (503)                  |
| `error-internal`                                                                             | a real 500 envelope. It was produced by a defect in the agent service (a comparison containing a station EV Spot no longer lists), reported in the Phase 4f-1 report; kept as the example of the `INTERNAL` envelope |

## Regenerating

```bash
mongod --port 27018 --dbpath <a throwaway folder>     # a throwaway MongoDB, in another terminal
cd agent-service && npm run fixtures:capture
```

The script is `agent-service/scripts/capture-client-fixtures.ts`. It replaces the `.json` files here and leaves this README and
`load.ts` alone. It uses a scripted model and the agent test suite's fixed fake EV Spot data, and a throwaway database that
it drops afterwards. It refuses to run (before connecting to anything or writing a file) unless the database is local, named
`evspot_agent_<something>_test`, and not the one in `MONGODB_URI`; and it refuses `NODE_ENV=production`. To use another
throwaway database, set `FIXTURE_CAPTURE_MONGODB_URI`. After regenerating, run the client tests: the schema tests show any
change in what the agent service sends.

A re-run rewrites a fixture only when its response changed in substance (anything but ids, times, hashes and timings);
unchanged files are kept as they are, so a re-run makes no churn. Rewritten files are plain `JSON.stringify` output: run
`npm run format` in `client/` afterwards. A fixture the script no longer captures is removed.
