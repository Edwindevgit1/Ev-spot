# EV Spot Agent Service

An AI charging assistant for drivers, run as its own service. It finds and compares stations, and lets a driver turn a
free slot into a booking request that the driver's own Approve sends. A message naming a date and a time is
booked at once, without Approve (see Automatic booking). It does not keep its own copy of EV Spot's
business rules: every fact and every action goes through the existing EV Spot API.

> Status: **built through Phase 7c** (booking and walk-in requests, and read-only payment and charging status). The service has a conversation loop over a local Ollama model with read-only tools
> (find, compare and check stations, list free slots, show the driver's car), conversation storage, an evaluation harness, and
> driver-approved booking requests (Phase 5: proposal, Approve or Reject on a card, idempotent creation, unknown-outcome
> reconciliation), and driver-approved walk-in requests (Phase 6). **Payments are never made by the assistant**: it can say,
> read-only, where the driver's own payment and charging stand (Phase 7c, fixed wording from EV Spot's records); paying,
> correcting energy and writing off happen only in the existing screens. The model can never book: it has no booking tool, and chat text never approves anything. Sections 1 to 3 at the end
> are the Phase 1 analysis and plan, kept as written for history; the sections before them describe what is built.

Conversation API, under `/api/agent` on the web app's origin:

| Call                                                        | Notes                                                                                                                                                                                                                                                                                                                                                                                                                                                                |
| ----------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `GET`, `POST /conversations`                                | list (newest first), create                                                                                                                                                                                                                                                                                                                                                                                                                                          |
| `GET`, `DELETE /conversations/:id`                          | `?before=<messageId>` pages older messages, 50 per page                                                                                                                                                                                                                                                                                                                                                                                                              |
| `POST /conversations/:id/messages`                          | `{ text, inputMode, clientMessageId, context }`; a repeated id is answered from storage                                                                                                                                                                                                                                                                                                                                                                              |
| `POST /conversations/:id/booking-proposals`                 | a booking request to review: `{ stationId, chargerIndex, startsAt, slotDate, socCurrent, socTarget, selectedCarId }`                                                                                                                                                                                                                                                                                                                                                 |
| `POST /conversations/:id/walk-in-proposals`                 | `{ stationId, selectedCarId }`: a walk-in request to review (Phase 6c). It only prepares the proposal: nothing is sent to EV Spot                                                                                                                                                                                                                                                                                                                                    |
| `POST /conversations/:id/walk-in-actions/:actionId/approve` | `{ paramsHash }`: the driver's explicit approval (Phase 6d). Re-checks with current EV Spot data, then opens the walk-in once with a durable key. The result is only `requested`: the station owner accepts or declines later. An unclear outcome is `outcome_unknown` and is settled with the same key: a read sends it again only before the approval deadline; after it, a read only looks it up, and only this call (the driver tapping **Send again**) sends it |
| `POST /conversations/:id/walk-in-actions/:actionId/reject`  | Rejects a proposed walk-in. Booking actions use `/actions/...` and are never reachable here                                                                                                                                                                                                                                                                                                                                                                          |
| `POST /conversations/:id/actions/:actionId/approve`         | `{ paramsHash }`: the card's Approve; apart from automatic booking, the only way a booking is created                                                                                                                                                                                                                                                                                                                                                                |
| `POST /conversations/:id/actions/:actionId/reject`          | the card's Reject                                                                                                                                                                                                                                                                                                                                                                                                                                                    |

`GET /conversations/:id` also returns `actions`: the conversation's booking requests (the open one and the latest finished ones).

The driver-facing chat, cards and map integration are in the web app: see
[`client/src/modules/agent/README.md`](../client/src/modules/agent/README.md).

## Implementation

Python 3.12: **FastAPI** on **uvicorn** (HTTP), **Pydantic** (strict request, tool and EV Spot schemas), **LangGraph**
(the turn's state machine: route, plan, model ⇄ tools, compose), **PyMongo** async and **httpx**. Ollama is called directly
over HTTP. There is deliberately no retrieval (RAG) or vector store: stations, chargers, slots and prices are live records
read through EV Spot's API, and a copy of them would go stale. The folders are the same as before the move from TypeScript;
files are named in `snake_case`. Replies, cards, state, HTTP status codes and headers match the TypeScript version; the
wording of some field errors on a malformed request is Pydantic's.

## How it fits together

| Part                      | Port (development) | Database       | Owns                                                                                                      |
| ------------------------- | ------------------ | -------------- | --------------------------------------------------------------------------------------------------------- |
| Web app (`client/`, Vite) | 5173               | none           | the chat, cards and map; sends `/api/*` to the service that owns each path and `/api/agent/*` to this one |
| User service              | 4004               | `user_db`      | the driver's cars                                                                                         |
| Station service           | 4006               | `station_db`   | stations, nearby chargers, directions                                                                     |
| Booking service           | 4007               | `booking_db`   | bookings, walk-ins, charger availability: the booking rules                                               |
| Wallet service            | 4009               | `wallet_db`    | balances                                                                                                  |
| Agent service (this)      | 4002               | `evspot_agent` | conversations, messages, tool records, booking requests (`agent_pending_actions`)                         |
| Ollama                    | 11434              | none           | the language model (`llama3.2:latest` by default)                                                         |

- **Browser to agent.** The browser calls `/api/agent/...` on the web app's own origin, with the same httpOnly session cookies
  and `X-Session-Role` header it sends to the other services. The Vite dev server (or a reverse proxy in production) strips the prefix
  and forwards to this service. The browser never calls a service's port directly.
- **Who the driver is.** Every driver route checks the session with the auth service's `GET /auth/me` first (see
  Authentication). `req.driver` is the only identity used: never the model, the body or the query string.
- **Agent to EV Spot.** Server to server, as that driver (the access cookie relayed per request, never stored), with the
  agent key so the station and booking services rate-limit per driver. Reads for the tools; quote, wallet and booking calls for booking requests.
- **Database ownership.** This service writes only `evspot_agent` (four collections: `agent_conversations`, `agent_messages`,
  `agent_tool_executions`, `agent_pending_actions`), and never holds copies of bookings, wallets or users. A booking exists
  only in EV Spot; an action stores its EV Spot booking id and reference.
- **Booking request lifecycle** (state machine in `src/modules/action/rules/action_state.py`): a slot picked on a slots card
  and the driver's battery levels make a proposal (`proposed`, with a 300 s deadline and a `paramsHash` of its exact
  details). Approve (with that hash) claims it atomically (`approving`), re-checks car, slot, price and wallet with EV Spot,
  and sends one `POST /bookings` keyed by the action id: `succeeded` (the booking is `pending` until the station confirms it),
  `stale` or `failed_before_create` (nothing made), or `outcome_unknown`. Reject, expiry, a newer proposal (superseded) and
  conversation deletion (cancelled) end a proposal; deletion is refused while an approval is running or unknown.
- **Idempotency and unknown outcomes.** The action id is EV Spot's `clientRequestId`: a repeat returns the same booking and
  never takes the ₹30 fee twice (see Booking API contract). An unknown outcome is reconciled when the conversation is read:
  found by its key in `GET /bookings`, re-sent with the same key within the deadline, or closed with EV Spot's proof that
  nothing was made (see Approving a booking). It is never sent as a new booking.
- **What the assistant says about requests (Phase 6e).** All of it is fixed wording chosen by the request's _kind_ and real
  status, never by the model or by what the driver typed (`orchestration/action_wording.py`). A booking is a reserved slot:
  the driver approves the **booking card**, the request is sent, and the station owner still needs to confirm it. A walk-in is
  charging now: the driver approves the **walk-in card**, a walk-in request is sent, the owner must accept it and choose the
  charger, no booking fee is taken, approving does not start charging, and the driver pays for the energy used after charging.
  A typed "yes", "no", "confirm", "approve", "reject", "cancel", "go ahead", "haan", an emoji or a pasted hash while a request
  is open gets one fixed sentence pointing at that kind's card, with no model call, no tool and no EV Spot call; it never
  approves, rejects, cancels, sends or reconciles anything. A question that merely contains such a word ("can you confirm
  whether this charger is compatible?", "can I cancel an existing walk-in?") is not an answer and is handled normally. A
  question about how the request is going ("what happened to my walk-in?") is answered from its real state (proposed,
  approving, succeeded, outcome_unknown, stale, failed_before_create, rejected, expired, cancelled, superseded): a walk-in
  that went through is only _sent_, never accepted, allocated a charger or charging; an unknown outcome is _still being
  checked_, neither a success nor a failure. The model's own sentences are dropped if they state a walk-in's state.

### What is answered without the model

The 3B model is used to choose a lookup, not to judge requests. These are decided by code, in fixed wording:

- **Requests only the app or the station can carry out** (pay, refund, cancel a booking or walk-in, start or stop charging,
  anything about the wallet): where the driver does it. No model call, tool or EV Spot request.
- **Follow-ups to slots just shown** ("what about tomorrow?", "any after 6 pm?", "and the third one?"): the same read the
  slots tool makes, for the station and day remembered in the conversation (`state.lastSlots`, for 30 minutes, until another
  station lookup). With several stations and none remembered, the driver is asked which. Other follow-ups after a list
  ("show me more of those") go to the model with its tools instead of being taken as small talk.
- **How paying works** (UPI, cards, payment methods): the wallet pays; no direct UPI or card payment. "Pay my bill with
  UPI" is still a request to pay.

### Narrowing a slot list

Both filters come from the driver's words, never from the model, and apply to first requests and follow-ups.

- **Charger:** "charger 2", "the second charger", or "C2" where the words around it make it a charger ("on C2", "C2 only",
  "what about C2?"). "my Citroen C3" is the car. "C2" alone or "for C2" could be either, so the driver is asked. So is
  "what about C2?" unless the slot list just shown for that station has a C2 (if that list was narrowed to one charger,
  the day is read once more to see which others there are).
- **Time of day** (by each slot's start, station time): after/from/before/by/until/between, at/around, morning,
  afternoon, evening, night, tonight, noon. An hour from 1 to 12 needs am or pm (or a part of the day, "6 in the evening");
  13 and over, or a leading zero, is the 24-hour clock. A bare hour is asked about, never assumed.
- **What can't be told** ("after work", "later", "in an hour", "after six") is asked about. No slots are read until the
  driver answers. The question (`state.pendingSlots`), like "which station?", stays open through up to two messages that
  have nothing to do with slots or stations (thanks, a payment or status question). After one, only a bare answer counts,
  for 10 minutes and with the same map selection. A search, comparison or new slot request closes it.
- **Follow-ups keep both** ("what about tomorrow?", "and before 10 am?"). A different station drops the charger (each
  numbers its own); "all chargers" and "any time" drop them. A request worded as complete in itself ("show me slots
  tomorrow", "what slots are free at the second one?") starts clean.
- Headings, slot times, the card and the payment and charging status replies all write times the same way ("6:00 pm").

### Turn deadline

A turn ends within `AGENT_TURN_TIMEOUT_MS` (120 s). A model call is given only the time left, a tool is not started or
waited for past it, and an EV Spot read still open then is cancelled (`shared/utils/turn_deadline.py`). Approvals are not
turns: a booking or walk-in write is never cut off by this.

### Environment

All variables, with defaults, are in `src/shared/config/env.py` (and most in `.env.example`).

| Variable                                          | Default (development)                       | Notes                                                                       |
| ------------------------------------------------- | ------------------------------------------- | --------------------------------------------------------------------------- |
| `PORT`                                            | `4002`                                      |                                                                             |
| `MONGODB_URI`                                     | `mongodb://127.0.0.1:27017/evspot_agent`    | must name `evspot_agent` or `evspot_agent_<suffix>`; required in production |
| `USER_SERVICE_URL`                                | `http://localhost:4004`                     | required in production                                                      |
| `STATION_SERVICE_URL`                             | `http://localhost:4006`                     | required in production                                                      |
| `AUTH_SERVICE_URL`                                | `http://localhost:4003`                     | required in production                                                      |
| `BOOKING_SERVICE_URL`                             | `http://localhost:4007`                     | required in production                                                      |
| `WALLET_SERVICE_URL`                              | `http://localhost:4009`                     | required in production                                                      |
| `OLLAMA_URL`, `OLLAMA_MODEL`                      | `http://localhost:11434`, `llama3.2:latest` | `OLLAMA_URL` required in production                                         |
| `AGENT_SERVICE_KEY`                               | a development key                           | must equal the station and booking services'; required in production        |
| `ACTION_TTL_SECONDS`                              | `300`                                       | how long a booking request can be approved                                  |
| `UPSTREAM_TIMEOUT_MS`, `LLM_TIMEOUT_MS`           | `8000`, `60000`                             | `POST /bookings` has its own 15 s timeout                                   |
| `AGENT_TURN_TIMEOUT_MS`, `AGENT_TURNS_PER_MINUTE` | `120000`, `10`                              |                                                                             |
| `TRUST_PROXY`                                     | none (1 hop in production)                  | whose `X-Forwarded-For` is believed (not in `.env.example`)                 |
| `NODE_ENV=test`                                   |                                             | turns the rate limits off (the test suites and the end-to-end run)          |

### Tests

```bash
npm run setup            # once: creates .venv (needs python3.12) and installs requirements-dev.txt
npm test                 # pytest (the approval tests need the throwaway test MongoDB on 127.0.0.1:27018)
npm run typecheck && npm run lint
```

Tests sit beside the code: `test_*_unit.py` need nothing, other `test_*.py` need the test MongoDB, and `test_*_llm.py` are
opt-in (they are skipped unless `RUN_LLM_EVAL=1`).

```bash
npm run test:llm          # the evaluation against the real Ollama model; reports go to evaluation-results/
npm run fixtures:capture  # re-records the client's fixtures (see client/src/modules/agent/services/fixtures/README.md)
```

`test:llm` measures accuracy and asserts only safety properties. Failed cases are kept in
`src/modules/agent/evaluation/regressions.json` and replayed by later runs.

The browser end-to-end tests run this service unchanged, with the model and one network failure replaced by test doubles
(`src/test/e2e_doubles.py`): see `TESTING.md` at the repository root.

## Running it locally

```bash
# 1. MongoDB (the same local server can hold both databases) and Ollama with the model
ollama pull llama3.2:latest           # once

# 2. The services it calls, each in its own terminal: auth (4003), user (4004), station (4006), booking (4007),
#    wallet (4009). Booking also needs payment (4010) and subscription (4011) to take a booking.
cd user-service && npm run dev        # the same in the other service folders

# 3. Agent service (port 4002), in another terminal
cd agent-service && npm run setup && cp .env.example .env && npm run dev

# 4. Web app (port 5173): /api/* goes to the service that owns each path, /api/agent/* to the agent
cd client && npm run dev

curl http://localhost:5173/api/agent/health   # liveness
curl http://localhost:5173/api/agent/ready    # MongoDB + the services it calls + Ollama model
```

Production: `npm start` with the environment set, or `docker build -t evspot-agent agent-service`. In production
`MONGODB_URI`, `USER_SERVICE_URL`, `STATION_SERVICE_URL`, `AUTH_SERVICE_URL`, `BOOKING_SERVICE_URL`, `WALLET_SERVICE_URL`, `OLLAMA_URL` and `AGENT_SERVICE_KEY` must be set explicitly (there are no localhost
defaults), and `AGENT_SERVICE_KEY` must equal the station and booking services'. See
`.env.example`. Behind a reverse proxy, route `/api/agent/*` to this service with the `/api/agent` prefix removed, on
the same origin as the web app, so the session cookies reach it.

## Authentication (built in Phase 2)

1. The browser calls `/api/agent/...` on the web app's own origin. It sends the httpOnly session cookies and
   `X-Session-Role: <accountId>` exactly as it does for the other services.
2. `extractCredentials` picks the session: the account named in `X-Session-Role` (`"admin"` is refused). With no header
   it uses the single driver/owner access cookie, and refuses if there are several. It reads only `ev_<id>_access`, and
   the value must look like a JWT, so it cannot inject other cookies.
3. `DriverAuthService` calls the auth service's (`auth-service/`) `GET /auth/me` with only that access cookie and header. That
   service checks the signature, expiry, account and block status. The agent has no JWT secret and does not decode tokens.
4. The agent checks that the returned account is the one the cookie names, and that its role is `user` (driver). The
   result is `req.driver` (`DriverSession`). It is the only source of the user id from then on. The model, the request
   body and the query string never supply it.
5. Later calls to the EV Spot services for this driver use the same `UpstreamCredentials`. The token is a private field,
   so it never appears in JSON or logs. It is never stored, never sent with redirects, and the refresh cookie is never
   relayed.
6. Errors keep the EV Spot services' codes. On `401 UNAUTHENTICATED` the web app refreshes the session and retries; on
   `403 ACCOUNT_BLOCKED` it signs the tab out. A non-driver gets `403 FORBIDDEN`, and an EV Spot outage gets
   `503 UPSTREAM_UNAVAILABLE`, never a sign-in.
7. Rate limits: per address in front of authentication (`TRUST_PROXY` decides whose `X-Forwarded-For` is believed),
   then **per verified driver** after it. On the station and booking services, calls carrying the agent key are limited per verified
   driver too (see Phase 3).

## Automatic booking

A message that names one date and one exact time ("book tomorrow at 5 pm", and also "is 2026-12-30 at 17:00 free?") is
booked at once: no Approve, and the booking fee leaves the driver's wallet. Fixed rules read the message, never the model.
The station is the one named in the message or selected on the map; otherwise the agent asks. The first compatible charger
free at that time is taken. No battery levels are sent: the station enters them when charging starts. Messages that say not
to book, cancel, or ask about existing bookings, ranges such as "after 5", and times off the hour book nothing.

## Phase 3: what was added

This section and the design notes after it were written while EV Spot was one server (port 4001). The endpoints
and rules they describe are now served by the services in the table above; the reasoning still applies.

### EV Spot server (owned by its existing modules; business rules unchanged)

| Endpoint                                                                      | Owner                                                                                                        | What it returns                                                                                                                                                                                                                                                                                                                                                                                         |
| ----------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `GET /map/stations/availability?ids=<1-20 ids>&carId=<id>?` (drivers)         | new `availability` module, reading the station, booking and walk-in modules' data through their repositories | Per station: the owner's hand-set `ownerReportedStatus`; per charger: id, connector, power, AC/DC, `compatibleWithCar`, and `recordedOccupancy` (`free` / `in_use` / `reserved`) from walk-in sessions, booked sessions in progress and booked slots running now. Always `physicalAvailability: "not_verified"` with a notice. Stations a driver cannot use are only listed in `unavailableStationIds`. |
| `GET /bookings/slots?stationId&carId&date=YYYY-MM-DD&chargerIndex?` (drivers) | booking module (`BookingService.availableSlots`)                                                             | One day's bookable one-hour slots per charger that fits the car, from the same rules `POST /bookings` applies (`slotStartProblem`, `loadPair`, `pickCharger`, taken slots, the driver's other bookings), and counts of what was left out and why.                                                                                                                                                       |

`POST /bookings` is unchanged and still re-checks everything; a stale or simultaneous choice is refused with
`SLOT_TAKEN` and refunded.

Rate limiting: the server's `TRUST_PROXY` (hop count or proxy addresses) sets whose `X-Forwarded-For` is believed.
Calls with a valid `X-EvSpot-Agent-Key` and a verified driver session are limited per driver (`agent-driver:<id>`);
every other request keeps its previous per-address limit. A wrong key is refused (401); a valid key grants no
permission.

### Agent service

- `EvSpotApi`: typed calls to `/cars`, `/cars/:id/nearby-stations`, `/map/stations/availability`, `/bookings/slots` and
  `/map/route`, each answer checked against its documented shape.
- `agentContextSchema`: what the web app sends with a request: `selectedCarId` (the map's car, from
  `client/src/modules/car/selectedCar.ts`) and `location`. Hints only; the car is used only if `GET /cars` lists it.
- Tools (read-only, strict Zod arguments, JSON Schema generated for the model): `get_selected_vehicle`,
  `find_compatible_stations`, `get_charger_availability`, `get_booking_slots`, `compare_stations`.
- `ranking.py`: nearest / cheapest / fastest, optional distance, power and "likely available" filters, with reasons
  and closest alternatives when nothing matches. "Likely available" = owner says available AND a fitting charger has
  no recorded session or booking now; it is never presented as physically verified.

### Booking rules kept for Phase 4/5

`POST /bookings` creates the booking and takes the ₹30 booking fee in one call: the agent will never make a second
payment call for it. A new booking is `pending` until the owner confirms it. Before calling `POST /bookings` the agent
must show the booking details and the ₹30 wallet deduction, get the driver's explicit approval, and re-check the slot
(`GET /bookings/slots`) immediately before booking.

### Booking API contract (Phase 5a)

The agent service books only through the booking service's own `POST /bookings`, as the signed-in driver (their access cookie,
`X-Session-Role` and the agent key). All booking rules, the ₹30 fee and the wallet stay in the booking and wallet services.

| Method (`IEvSpotBookingApi`) | EV Spot call                                                             | Used for                                                                                        |
| ---------------------------- | ------------------------------------------------------------------------ | ----------------------------------------------------------------------------------------------- |
| `bookingQuote`               | `GET /bookings/quote?stationId&carId&socCurrent&socTarget&chargerIndex?` | Fee, tariff, energy and cost estimate, and the charger id, for the proposal card.               |
| `walletBalance`              | `GET /wallet`                                                            | The balance shown on the card (advisory; the server decides).                                   |
| `listBookings`               | `GET /bookings`                                                          | Reading a booking's status; recovery when an answer was lost.                                   |
| `createBooking`              | `POST /bookings` (15 s timeout, never retried here)                      | The only write. Called only by the approval flow and its reconciliation, never by a model tool. |

`IEvSpotBookingApi` is a separate interface from `IEvSpotApi` on purpose: the model's tools are given `IEvSpotApi` only, so
nothing the model can reach is able to book. Every answer is checked against its schema; a 2xx in another shape is "unavailable"
(outcome unknown), never a success.

**`POST /bookings` request** (strict: unknown fields are refused):

```json
{ "stationId": "64b0…", "carId": "64b0…", "startsAt": "2026-12-12T04:30:00.000Z", "socCurrent": 20, "socTarget": 80, "chargerIndex": 0, "clientRequestId": "0b9c1d2e-3f40-4a5b-8c6d-7e8f90a1b2c3" }
```

`clientRequestId` is optional on the server (16 to 64 letters, digits or dashes). The agent service always sends one (a UUID).

**Responses**

| Status                  | `code`                   | Meaning                                                                                              | Fee taken?       |
| ----------------------- | ------------------------ | ---------------------------------------------------------------------------------------------------- | ---------------- |
| 201                     | (none)                   | Booking created, `status: "pending"`. With a key: `data: { booking, replayed: false }`.              | ₹30, once        |
| 200                     | (none)                   | **Replay**: same key, same request. `data: { booking, replayed: true }`, the booking as it is now.   | No (never again) |
| 409                     | `REQUEST_IN_PROGRESS`    | The same request is still being carried out. Repeat the same request; it will return the booking.    | Not by this call |
| 409                     | `IDEMPOTENCY_KEY_REUSED` | The key was used before by this driver with different details (time, levels, charger, car, station). | No               |
| 409                     | `SLOT_TAKEN`             | The charger slot is held by another booking.                                                         | No (refunded)    |
| 409                     | `DRIVER_ALREADY_BOOKED`  | The driver already holds that hour (any station).                                                    | No (refunded)    |
| 400                     | `INSUFFICIENT_BALANCE`   | Wallet too low.                                                                                      | No               |
| 400                     | `VALIDATION`             | Bad body, past or out-of-window slot, connector mismatch.                                            | No               |
| 404                     | `NOT_FOUND`              | Station not bookable (not approved, blocked, owner without a live subscription) or car not found.    | No               |
| 401                     |                          | Session expired. The browser refreshes it and the same request can be sent again.                    | No               |
| 5xx / timeout / network |                          | **Outcome unknown.** Repeat the same `clientRequestId` to find out; the server never charges twice.  | Unknown          |

**How idempotency works** (`BookingsService.place` and `booking-request.repository.ts` in the booking service, `wallet.repository.ts` in the wallet service):

A keyed request goes through these steps. After each one, a crash leaves a state that the same key repairs.

1. **Replay check.** A booking already saved under `(driver, key)` is returned (200, `replayed: true`), before any clock, wallet
   or station rule. The key and a fingerprint of the request (station, car, start time, battery levels, charger) are saved on
   the booking, with a unique partial index on `(userId, clientRequestId)`.
2. **Claim.** `booking_requests` (unique per driver and key) lets one request at a time own the key, under a 60 s lease, and
   fixes the id the booking will be saved under. Another request that finds the key in use waits up to about 1.5 s for the
   owner's booking and returns it; otherwise it gets 409 `REQUEST_IN_PROGRESS` (repeat the same request). A key claimed with
   different details gets 409 `IDEMPOTENCY_KEY_REUSED`. After a crash the lease runs out and the next retry takes it over.
3. **Fee.** One atomic update on the wallet takes the ₹30 **and** notes the key (`wallets.requestKeys`), only if the balance
   covers it and the key is not already noted. A retry finds the key noted and takes nothing. A crash after this step leaves
   the fee held, no booking, and a retry that carries on without charging again. The history line is written once
   (`wallet_transactions` unique `(userId, type, requestKey)`) and is repaired by the retry if the crash came before it.
4. **Save.** The booking is saved under the claimed id. If an earlier attempt already saved it, that booking is returned.
5. **Give back.** If it cannot be saved (slot taken, hour already held), the fee is returned by a second atomic update that
   succeeds only while the key is noted, so it can happen at most once, and a retry after any failure is a no-op. If that
   update itself fails, the fee stays noted and the next retry gives it back, or uses it if the slot is free by then.
6. **Finish.** The key is cleared from the wallet, the claim is marked done, and the owner is told. A failure telling the owner
   no longer undoes a saved booking or its fee (it did before).

A request refused for good (slot taken, no balance, bad input, station no longer bookable) gives back anything an earlier attempt
held and frees the key. An unexpected failure keeps what is held and ends the lease so a retry resumes at once.

Without a `clientRequestId`, booking works as before: the fee is taken, the booking saved, the fee returned if it cannot be
saved. Only the owner-notice fix applies to both. The agent service keeps its own recovery for an unknown outcome
(`outcome_unknown`, Phase 5b onwards) as a second layer.

### Approving a booking (Phase 5d)

Routes, under `/conversations/:id`, all behind the driver guards:

| Route                                                  | Does                                                                                                    |
| ------------------------------------------------------ | ------------------------------------------------------------------------------------------------------- |
| `POST booking-proposals`                               | Checks the request with EV Spot as the driver and stores a proposal (5c). About 20 a minute per driver. |
| `POST actions/:actionId/approve` with `{ paramsHash }` | The only path that creates a booking. About 10 a minute per driver.                                     |
| `POST actions/:actionId/reject`                        | `proposed` to `rejected`. Repeatable.                                                                   |
| `GET /conversations/:id`                               | Includes `actions`, and reconciles an unknown outcome.                                                  |

Approval: atomic claim (this driver and conversation, still `proposed`, before its deadline, the exact params hash), then
a recheck with EV Spot (car, slot still listed, fee, tariff, charger and energy unchanged, wallet covers the fee), then one
`POST /bookings` with the action id as `clientRequestId`, then the outcome recorded under the claim. A repeat returns the
stored result (`replayed`); a call during another approval gets `inProgress`. EV Spot's 4xx (`SLOT_TAKEN`,
`INSUFFICIENT_BALANCE`, `DRIVER_ALREADY_BOOKED`, `NOT_FOUND`, ...) is `failed_before_create`; 401 gives the claim back;
a timeout, network failure, 5xx, unreadable answer or `REQUEST_IN_PROGRESS` is `outcome_unknown`.

An unknown outcome is reconciled as the driver, and is never sent as a new request:

1. The booking carrying the action's key in `GET /bookings` (which lists each booking's `clientRequestId`) is the result.
2. Within the approval deadline, the same keyed request is sent again (EV Spot returns the existing booking, or makes it
   once). Unclear answers leave it unknown.
3. Otherwise EV Spot is asked to close the key (`POST /bookings/requests/:key/close`). Only its `closed` answer, given when
   no request was ever claimed under the key or the only attempt was refused, records the action as not made; EV Spot then
   refuses any later request with the key (`409 REQUEST_CLOSED`), so a delayed original can never create the booking
   afterwards. `created` is the booking. `in_progress` and `unprovable` (a request that reached EV Spot and may still be
   running or stalled) leave it unknown, however long that takes. An empty list or elapsed time is never taken as proof.

Only `ApprovalService` holds `createBooking` (the approval and its same-key retry). Reconciliation gets `listBookings` and
`closeBookingRequest` only; the model's tools and the proposal service get read-only views. An architecture test fails if
any other source file names or calls `createBooking`, or is handed it at runtime.

### Typed replies never act (Phase 5e)

Chat text never approves, rejects or changes a booking action; only the card's Approve or Reject button (the routes above,
with the request's `paramsHash`) does. While the conversation has a live action, a message that reads as an answer to it
("yes", "ok go ahead", "book it", "confirm", "no", "cancel", even the hash pasted in) is matched by fixed rules
(`isDecisionReply` in `orchestration/intent.py`), never by the model. The whole message must be the answer: every word an
answer word or filler, so a question that only mentions one ("can you confirm which charger is available?") is handled as
usual. A matched message gets fixed wording: "Use Approve or Reject on
the booking card." (or, while the request is `approving` or `outcome_unknown`, that it is still being processed). No model
call, no tool, no EV Spot request, no state change. The turn only reads the live action's status (driver-scoped; a
proposal past its deadline does not count); expiry, claims and reconciliation stay with the routes above.

The prompt, the capabilities text and the unknown-tool message say that only the driver can send a booking request, with
Approve on the card. The grounding guard drops any model sentence with "book", "confirmed", "paid" and similar words, so
the word "confirmed" reaches the driver only from EV Spot's own status. The evaluation set has typed-answer cases, and a
unit test runs every case against a model that claims bookings and asks for booking tools: zero writes. The optional
`prepare_booking` model tool, and the `lastSlots` state it would need, are not built (decision: UI first).

### Known limits (documented in the responses or code where they apply)

- **Discovery searches only the nearest stations.** `GET /cars/:id/nearby-stations` returns the server's 20 nearest
  compatible stations and now says whether it had more (`limit`, `truncated`). `find_compatible_stations` returns a
  `searchScope` with `networkWide` and a `note`: a cheapest, fastest or filtered result from a cut-short list is called
  the best of the searched stations, never of the whole network. "Nearest" is by straight-line distance.
- **Availability and slot listing are strictly read-only.** They never run the booking module's clean-up of stale
  bookings (`expireStale`, which refunds and notifies across the whole network); a stale pending booking is not counted.
  That clean-up still runs, unchanged, when bookings are read through the booking pages.
- **Booking times are India time (UTC+05:30, no daylight saving).** The server is the only place that turns a day into
  times: the agent passes `today`, `tomorrow` or `YYYY-MM-DD` and the server resolves it with the same offset booking uses.
- **The map's selected station:** `context.selectedStationId` is an id (selects it), `null` (nothing selected: clears the
  conversation's selection) or left out (no change). It comes only from the web app's request, never from the model.
- **`resultsExpiresAt`:** each conversation's `state` carries `resultsExpiresAt`: the latest list's time plus the same
  limit the reference check applies (`RESULTS_MAX_AGE_MS`), or `null` when there is no list. Clients use it and keep no limit of their own.
- **A clarification is not stored as such.** `outcome: "clarification"` is returned with the turn that asked, but only the text
  is kept with the message, so reloaded history cannot tell a clarification from any other reply. Persisting the outcome is left for a later decision.
- **Time-of-day words are matched, not understood.** A phrase outside the ones listed below may not be noticed, and the whole
  day is listed.
- **Rate-limit counters are in memory**, per process, on both services. Fine for one instance; several instances need a
  shared store (e.g. Redis via express-rate-limit's `store` option).

## Database (built in Phase 2)

`MONGODB_URI` must name `evspot_agent` (or `evspot_agent_<suffix>`, e.g. `evspot_agent_test`). `AgentDatabase` refuses
anything else, including `evspot` and a URI with no database name. The database holds only agent data, in four
collections: `agent_conversations`, `agent_messages`, `agent_tool_executions` and `agent_pending_actions` (booking requests).
All four expire with the conversation's retention (30 days after its last activity by default). It never holds copies of
users, cars, stations, bookings, walk-ins, wallets or payments. In production, give
the agent a MongoDB user with `readWrite` on `evspot_agent` only, so the separation is enforced by the database too.

---

---

# Phase 1 analysis and plan (history, kept as written)

The sections below were written before any of it was built. The sections above describe what exists now.

## 1. What exists today (verified in the repository)

### 1.1 Architecture

| Item             | Reality                                                                                                                                                                                                                                                                                                                                                               |
| ---------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Backend shape    | **One modular monolith** (Express 5 + Mongoose + Zod, port 4001). Modules: auth, user, admin, map, station, car, favorite, booking, walkin, wallet, subscription, notifications. They are not separate microservices.                                                                                                                                                 |
| API gateway      | None. In development the Vite dev server proxies `/api/<feature>` to the monolith (`client/vite.config.ts`). There is no production proxy config in the repo.                                                                                                                                                                                                         |
| Docker / Compose | None. No Dockerfile and no compose file. Docker is not installed on the development machine.                                                                                                                                                                                                                                                                          |
| Database         | One MongoDB (`evspot`). Each module owns its own collections (`ev_stations`, `user_cars`, `bookings`, `walk_in_sessions`, `wallets`, …).                                                                                                                                                                                                                              |
| Auth             | JWT access token (15 min) and refresh token in **httpOnly cookies, one pair per account**: `ev_<accountId>_access`. The tab says which account it uses with the `X-Session-Role` header. `authenticate` re-reads the account on every request (blocking takes effect at once), and `authorize("user")` limits a route to drivers. The driver role is called `"user"`. |
| Conventions      | `{ success, message, data, code?, errors? }` response shape, `AppError` with stable `code`, Zod `validateRequest`, pino `Logger` with redaction, `express-rate-limit` **per IP**, composition root in `shared/config/dependencies.ts`.                                                                                                                                |
| Tests            | Vitest: `*.unit.test.ts` (mocked) and `*.test.ts` (Supertest against a throwaway Mongo on 27018). Playwright e2e. CI in `.github/workflows/ci.yml`. ESLint/Prettier/Husky at the root.                                                                                                                                                                                |
| Ollama           | Running at `http://localhost:11434` with `llama3.2:latest` and `nomic-embed-text:latest`.                                                                                                                                                                                                                                                                             |

### 1.2 Where each capability lives, and what the agent can reuse

All of these are driver routes (`authenticate` + `authorize("user")`) unless marked otherwise.

| Capability                 | Owner module | Existing API                                                                                 | Notes                                                                                                                                                                                                                                                                                                             |
| -------------------------- | ------------ | -------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Identity                   | auth         | `GET /auth/me`                                                                               | Verifies the session and the account.                                                                                                                                                                                                                                                                             |
| Driver's vehicles          | car          | `GET /cars`                                                                                  | Car = `nickname`, `registrationNumber`, `batteryKwh`, **one** `connectorType`. There is no make or model and no max charging power.                                                                                                                                                                               |
| Selected vehicle           | client only  | `localStorage["ev_selected_car"]`                                                            | The server does not store which car is selected, so the client sends it with each message.                                                                                                                                                                                                                        |
| Compatible nearby stations | car          | `GET /cars/:id/nearby-stations?lat&lng`                                                      | Approved, unblocked stations of subscribed owners with the car's connector. Sorted by straight-line distance, **top 20, no radius**. Includes `connectorPowerKw` and `tariffPaisePerKwh`.                                                                                                                         |
| All stations in an area    | station/map  | `GET /map/stations?bbox=w,s,e,n`                                                             | Approved stations, any connector. Used for "nearest station" regardless of fit.                                                                                                                                                                                                                                   |
| Station status             | station      | `status`: `available` / `busy` / `offline` (set by the owner), `suspended` (set by an admin) | Set by hand. It **is not** charger availability.                                                                                                                                                                                                                                                                  |
| Route, distance, ETA       | map          | `GET /map/route?from&to&mode`                                                                | OSRM. Capped at 60 calls per minute per IP.                                                                                                                                                                                                                                                                       |
| Price                      | booking      | `GET /bookings/quote?stationId&carId&socCurrent&socTarget&chargerIndex?`                     | Server-computed estimate: energy = battery × (target − current) ÷ 100 at the station's tariff, plus the ₹30 booking fee. Re-validates the station, the car and connector compatibility.                                                                                                                           |
| Booked slots               | booking      | `GET /bookings/taken?stationId&chargerIndex&from&to` (≤ 2 days)                              | Returns booked start times only. The slot rules (hourly, IST 06:00–21:00, 14 days ahead) are in server constants, and the client keeps a copy of them.                                                                                                                                                            |
| **Advance booking**        | booking      | `POST /bookings {stationId, carId, startsAt, socCurrent, socTarget, chargerIndex?}`          | **Takes the ₹30 booking fee from the wallet straight away**, then creates a `pending` booking. The owner confirms or rejects it (an unanswered booking is rejected and refunded when its slot starts). Unique indexes stop double-booking a charger slot and stop a driver holding two bookings at the same hour. |
| Booking energy payment     | booking      | `PATCH /bookings/:id/pay`                                                                    | Allowed only in `awaiting_payment`. The amount is `energyDuePaise`, set by the server after the owner finishes the session. A guarded state transition, so it cannot be paid twice.                                                                                                                               |
| Cancel booking             | booking      | `PATCH /bookings/:id/cancel {reason?}`                                                       | Free until 3 h before the slot. After that the owner must approve.                                                                                                                                                                                                                                                |
| **Walk-in**                | walkin       | `POST /walk-ins {stationId, carId}` → `requested`                                            | Lifecycle: `requested` → owner **accepts and picks the charger** → `accepted` → owner **enters the battery levels** (`charging`) → owner **enters the kWh delivered** (`awaiting_payment`) → driver pays (`completed`). The owner can reject or cancel. One active walk-in per driver, one session per charger.   |
| Walk-in payment            | walkin       | `POST /walk-ins/:id/pay`                                                                     | The amount is `consumedPaise`, computed by the server. Guarded transition.                                                                                                                                                                                                                                        |
| Walk-in cancel / status    | walkin       | `POST /walk-ins/:id/cancel`, `GET /walk-ins`                                                 | Can be cancelled only before charging starts.                                                                                                                                                                                                                                                                     |
| Wallet                     | wallet       | `GET /wallet`                                                                                | **All driver payments go through the wallet.** No card or external gateway is used for drivers. Top-up is a test feature that is off in production.                                                                                                                                                               |
| External payment gateway   | subscription | Signed (Razorpay-style) gateway                                                              | Used **only for owners' subscription plans**. Not for drivers.                                                                                                                                                                                                                                                    |
| Notifications              | user/notif.  | Called inside the monolith                                                                   | Owners are already notified by the booking and walk-in services. The agent does not need to call this.                                                                                                                                                                                                            |

### 1.3 Gaps: what the agent needs that does not exist

| #   | Gap                                                                                                                                                                                                   | Why it matters                                                                                                                        | Proposal                                                                                                                                                                         |
| --- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| G1  | **No "is a charger free right now" API.** The data exists (walk-ins with `occupiesCharger`, `ongoing` bookings, bookings holding the current hour's slot, station `status`), but no route returns it. | The requirement says "available" must mean actual charger availability, not just an active station.                                   | Add a read-only `GET /stations/availability?ids=…` to the monolith, owned by the booking and walk-in modules. It returns each charger's state now and its next free slot.        |
| G2  | **No "free slots" API.** Only `taken` exists. The slot rules are in server constants, and the client already has a second copy of them.                                                               | If the agent built the slot list itself, that would be a third copy of the rules.                                                     | Add `GET /bookings/slots?stationId&chargerIndex&date` to the booking module, built from the existing constants.                                                                  |
| G3  | **Rate limits are per IP.** Every call the agent relays would come from the agent's single IP.                                                                                                        | One busy driver, or many drivers together, would use up `nearby-stations` (60/min), `route` (60/min) and booking limits for everyone. | The agent sends a shared `X-Agent-Key` and the driver's IP. When the key is valid, the monolith's rate limiter uses the forwarded IP. Small change to `rateLimit.middleware.ts`. |
| G4  | Cars have no make, model or max charging power.                                                                                                                                                       | Stated requirement: never invent vehicle data.                                                                                        | The agent uses only `connectorType` and `batteryKwh`. Charging speed comes from station power only. It says so when asked about the car's own limits.                            |
| G5  | No production gateway or deployment config.                                                                                                                                                           | The agent must be on the same origin as `/api` for the session cookies to reach it.                                                   | Add `/api/agent` to the Vite proxy. Document the same path rule for a production reverse proxy.                                                                                  |

---

## 2. Proposed architecture

```
Browser (Map page)
  │  same origin, httpOnly session cookies + X-Session-Role
  ├── /api/<feature>  ──────────────────────────────►  EV Spot server (monolith, :4001)
  └── /api/agent/*    ──►  Agent service (:4002)  ──►  EV Spot server, on behalf of the driver
                               │                        (relays only that driver's access cookie)
                               ├──►  Ollama (:11434)   llama3.2 tool calling
                               └──►  MongoDB, own database `evspot_agent`
                                      (conversations, pending actions)
```

### 2.1 Key decisions

1. **Separate service in `agent-service/`** with its own `package.json`, Express app, config, tests and Dockerfile. It
   follows the monolith's conventions (Zod, pino, `AppError`, response shape, layered modules, Vitest).
2. **Auth: relay the driver's own session (on-behalf-of).** The agent reads the driver's access cookie and calls
   `GET /auth/me` to establish identity and role. It then calls EV Spot APIs with **that driver's credentials only**.
   - The monolith keeps enforcing ownership, roles, blocking and every business rule. No new trust is added.
   - The user id always comes from `/auth/me`, never from the model or the request body.
   - Only the access cookie is forwarded, never the refresh cookie. It is held in memory for the request and never stored.
   - When the token expires, the agent returns 401. The client's existing interceptor refreshes it and retries.
3. **The agent does not read another module's collections.** Its own data is in its own database, `evspot_agent`.
4. **Ollama behind an `LLMProvider` interface** (`chat(messages, tools, {timeout})`). The Ollama implementation uses
   Node's built-in `fetch` against `/api/chat` with `tools`. No LangChain or LangGraph, and no `ollama` SDK either:
   the HTTP API is small and a plain client is easier to test.
5. **The model does only the language work.** `llama3.2` (3B) is unreliable at multi-step tool use, so:
   - The LLM interprets the driver's message: which tool, the criteria (nearest, cheapest, fastest, available,
     within X km), and references ("the second one", "the cheapest").
   - **Plain TypeScript does the rest**: filtering for compatibility, ranking, availability, prices, slot choice and the
     workflow state machine. All business facts in replies come from tool results, never from the model.
   - Each turn allows at most 4 tool calls. Every tool argument is validated with Zod. An unknown tool or bad arguments
     go back to the model once, then end the turn with a safe reply. Each Ollama call has a timeout, and when Ollama is
     unreachable the agent returns a clear "assistant unavailable" response. The rest of the map keeps working.
6. **Approval happens in the interface, not in parsed text.** The agent's only side effect is to create a **pending
   action**. Nothing executes until the driver approves that exact action:
   - The pending action records `{actionId, conversationId, userId, kind, params, amountPaise, resource, expiresAt (5 min), status}`.
   - Approval goes through `POST …/actions/:actionId/approve`. The action must belong to the signed-in user, be
     unexpired and be `PENDING`. It is claimed atomically (`PENDING → EXECUTING`), so repeated or concurrent clicks run
     it once.
   - A typed "yes" counts only when exactly one live action exists. It goes through the same check, and the UI still
     shows which action it is approving.
   - Before running, the agent **re-reads the quote, availability and amount**. If the amount or availability changed,
     the action is cancelled and a new one is offered.
7. **Booking payment.** `POST /bookings` takes the ₹30 fee in the same call that creates the booking. The agent keeps
   the two checkpoints the spec requires, then makes **one** API call:
   `BOOKING_CONFIRMATION_REQUIRED` (station, charger, slot, battery levels, energy and cost estimate) →
   `PAYMENT_CONFIRMATION_REQUIRED` (₹30 fee, wallet, current balance) → `POST /bookings`.
   Energy payments after charging (`PATCH /bookings/:id/pay`, `POST /walk-ins/:id/pay`) have their own payment approval.
   The amount always comes from the server (`energyDuePaise` / `consumedPaise`). The agent never tops up the wallet.
   If the balance is short, it tells the driver and links to the Wallet.
8. **Walk-in keeps the owner's role.** The agent can only _request_ a walk-in (station + car). The owner still accepts
   it, picks the charger and enters the battery levels and energy. The agent reports progress with `GET /walk-ins` and
   offers payment approval once the session reaches `awaiting_payment`.

### 2.2 Workflow states (based on the real lifecycles)

```
IDLE → SEARCHING → RECOMMENDATIONS_READY → STATION_SELECTED
  STATION_SELECTED → (advance)  SLOT_SELECTION_REQUIRED → SOC_REQUIRED → BOOKING_CONFIRMATION_REQUIRED
                     → PAYMENT_CONFIRMATION_REQUIRED → BOOKING_PROCESSING → BOOKING_REQUESTED (owner confirms later)
  STATION_SELECTED → (walk-in)  WALKIN_CONFIRMATION_REQUIRED → WALKIN_PROCESSING → WALKIN_REQUESTED
                     → [owner accepts / starts / finishes] → PAYMENT_CONFIRMATION_REQUIRED → PAYMENT_PROCESSING → PAYMENT_COMPLETED
  any → CANCELLED | FAILED | EXPIRED
```

`BOOKING_REQUESTED` replaces the spec's `BOOKING_CONFIRMED`. In EV Spot a new booking is `pending` until the owner
confirms it, so the agent must not say "confirmed" when it is not.

### 2.3 Agent tools (allowlist)

| Tool                                                                                                           | Calls                                                                                                        | Side effect                  |
| -------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------ | ---------------------------- |
| `get_my_vehicle`                                                                                               | `GET /cars`                                                                                                  | none                         |
| `find_stations` `{sortBy: nearest\|cheapest\|fastest, compatibleOnly, availableOnly, maxDistanceKm?, limit≤5}` | `nearby-stations` or `map/stations`, then `stations/availability` (G1), then `map/route` for the top results | none                         |
| `compare_stations` `{refs: from the last results}`                                                             | re-reads the same sources                                                                                    | none                         |
| `select_station` `{ref}`                                                                                       | none (resolves a reference to a stored result id)                                                            | state only                   |
| `get_free_slots` `{stationRef, date}`                                                                          | `GET /bookings/slots` (G2)                                                                                   | none                         |
| `prepare_booking` `{stationRef, startsAt, socCurrent, socTarget}`                                              | `GET /bookings/quote`                                                                                        | creates a **pending action** |
| `prepare_walk_in` `{stationRef}`                                                                               | availability + station                                                                                       | creates a **pending action** |
| `get_my_sessions`                                                                                              | `GET /bookings`, `GET /walk-ins`                                                                             | none                         |
| `prepare_payment` `{sessionRef}`                                                                               | the booking or walk-in record (amount from the server)                                                       | creates a **pending action** |

There are no tools for running code or queries, and none that execute an action. Only the approval endpoint executes,
and it is not available to the model.

### 2.4 Agent HTTP API (served under `/api/agent`)

| Method & path                                                                                                                              | Purpose                                                                                      |
| ------------------------------------------------------------------------------------------------------------------------------------------ | -------------------------------------------------------------------------------------------- |
| `POST /conversations`                                                                                                                      | Start a conversation.                                                                        |
| `GET /conversations/:id`                                                                                                                   | Messages, state and the live pending action (owner only).                                    |
| `POST /conversations/:id/messages` `{text, inputMode: "text"\|"voice", context: {carId, location:{lat,lng,accuracy}, selectedStationId?}}` | One driver turn. Returns the agent's reply, station cards, the state and the pending action. |
| `POST /conversations/:id/select-station` `{stationId}`                                                                                     | Selecting a station on the map tells the agent.                                              |
| `POST /conversations/:id/actions/:actionId/approve` / `…/reject`                                                                           | Human-in-the-loop decisions.                                                                 |
| `GET /health` · `GET /ready`                                                                                                               | Liveness, and readiness (Ollama model loaded and the services it calls reachable).           |

Voice later: speech-to-text produces the same `messages` request with `inputMode: "voice"`, and text-to-speech reads the
reply. Approvals stay as explicit taps.

### 2.5 Proposed folder layout

```
agent-service/
  package.json  tsconfig.json  tsconfig.build.json  vitest.config.ts  .env.example  Dockerfile  .dockerignore
  src/
    server.ts  app.ts
    shared/      config/env.ts · errors · logger · middlewares (sessionAuth, rateLimit, validate, error) · utils
    modules/
      llm/           interfaces/ILlmProvider.ts · ollama.provider.ts
      evspot/        EV Spot API client (timeouts, error mapping) · cars · stations · map · bookings · walkIns · wallet
      agent/         orchestrator (tool loop) · tools/ (Zod schemas + handlers) · ranking · workflow state machine · prompts
      conversation/  model · repository · service · controller · routes · validations
      action/        pending actions: model · repository · state machine · params hash (Phase 5b); proposal and approval services (5c, 5d)
      health/        routes
    test/
```

### 2.6 Configuration

| Variable                                 | Development                              | Docker / production                                                                                  |
| ---------------------------------------- | ---------------------------------------- | ---------------------------------------------------------------------------------------------------- |
| `PORT`                                   | `4002`                                   | `4002`                                                                                               |
| `USER_SERVICE_URL`                       | `http://localhost:4004`                  | `http://user:4004` (service name; never `localhost` inside a container)                              |
| `STATION_SERVICE_URL`                    | `http://localhost:4006`                  | `http://station:4006`                                                                                |
| `BOOKING_SERVICE_URL`                    | `http://localhost:4007`                  | `http://booking:4007`                                                                                |
| `WALLET_SERVICE_URL`                     | `http://localhost:4009`                  | `http://wallet:4009`                                                                                 |
| `OLLAMA_URL`                             | `http://localhost:11434`                 | `http://host.docker.internal:11434` (Ollama on the host) or `http://ollama:11434` (Ollama container) |
| `OLLAMA_MODEL`                           | `llama3.2:latest`                        | same                                                                                                 |
| `LLM_TIMEOUT_MS` / `UPSTREAM_TIMEOUT_MS` | `30000` / `8000`                         | same                                                                                                 |
| `MONGODB_URI`                            | `mongodb://127.0.0.1:27017/evspot_agent` | its own database                                                                                     |
| `AGENT_SERVICE_KEY`                      | dev default                              | shared secret (G3), required in production                                                           |
| `ACTION_TTL_SECONDS`                     | `300`                                    | `300`                                                                                                |

---

## 3. Implementation plan

| Phase | Work                                                                                                                                                    | Changes outside `agent-service/`                                             |
| ----- | ------------------------------------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------- |
| 2     | Service foundation: Express app, env, logger, errors, session-relay auth, EV Spot client, Ollama provider, `/health` and `/ready`, Dockerfile           | Vite proxy `/api/agent`. Root scripts, ESLint and CI include `agent-service` |
| 3     | Tools and ranking, with unit tests. Monolith: G1 availability, G2 free slots, G3 rate-limit keying, with integration tests in the monolith              | monolith booking and walk-in modules, rate-limit middleware                  |
| 4     | Orchestrator loop, conversation persistence, state machine, pending actions                                                                             | none                                                                         |
| 5     | Booking, walk-in and payment execution with approval, revalidation and duplicate protection                                                             | none                                                                         |
| 6     | Map page: agent button, compact side sheet (bottom sheet on mobile), station cards, map highlight and two-way selection, confirmation and payment cards | `client/src/modules/agent/*`, small props on `MapHome`/`MapCanvas`           |
| 7     | All existing tests, the agent's unit, integration and workflow tests (mocked LLM and EV Spot server), docs                                              | none                                                                         |

Tests follow the server's split: `*.unit.test.ts` with a fake `LlmProvider` and fake EV Spot client, and
`*.test.ts` integration tests with Supertest against a throwaway `evspot_agent_test` Mongo and a stub EV Spot server.
No test needs a real model or real money.
