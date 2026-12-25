# Charging assistant (client module)

The driver-facing chat for the EV Spot charging assistant. It talks to the **agent service** (`../../../../agent-service`),
a separate backend, and draws the assistant's station suggestions on the existing map. Drivers only: station owners and
admins do not see it.

**What it does today:** finds and compares charging stations for the driver's car, shows what EV Spot records about their
chargers, lists free booking times, and shows the results as cards in the chat and as numbered pins on the map.

**Booking requests (Phase 5f):** on a current slots card the driver picks a slot, checks the battery levels (prefilled 20% and
80%, always shown, never sent without "Review booking"), and gets a booking request card with the agent service's figures, the
₹30 fee and the approval deadline. Only the card's **Approve** sends it (and only its **Reject** turns it down): chat text never
does either. A sent request is `pending` until the station confirms it in EV Spot.

**Walk-in requests (Phase 6f):** a walk-in is charging now, with no slot. On a current station or charger-records card the driver
presses "Review walk-in request" and gets a walk-in request card: the station, their car and its connector, the price, the owner's
reported status, the fitting chargers EV Spot records (and whether a session or booking is recorded on each), the server's
warnings and wording, and the approval deadline. Only the card's **Approve** sends it and only its **Reject** turns it down; chat
text never does either. A sent request is only "sent to the station": the owner still has to accept it and choose the charger, it
does not start charging, no booking fee is taken, and the driver pays for the energy used after charging. The map's own walk-in
card then shows it.

**What it does not do:** pay, cancel a booking or a walk-in, or book or request a walk-in from chat. The assistant itself (the model)
cannot make, approve or reject a request.

## Structure

```
agent/
  index.ts                  what other modules import (useAgent, AgentLauncher, AgentPanel, map helpers)
  types.ts                  types inferred from the Zod schemas, plus the frozen MessageDraft
  services/
    agent.service.ts        one function per API call, over the shared axios client (no second client)
    agent.schemas.ts        Zod schemas: every response is checked here, cards one at a time
    fixtures/               real responses captured from the agent service (see its README); test data only
  hooks/
    agentReducer.ts         pure state machine: conversations, messages, pending sends, errors, selectors
    useAgent.ts             the hook: wires the reducer to the service; the single source of chat state
    agentErrors.ts          toAgentError: every failure becomes one AgentError (kind, message, retryable, ...)
  components/
    AgentLauncher.tsx       the round map button that opens and closes the panel
    AgentPanel.tsx          the panel: header, history, new chat, delete, empty state
    ConversationList.tsx, MessageList.tsx, MessageBubble.tsx, Composer.tsx, TypingIndicator.tsx, ErrorBanner.tsx
    cards/                  one component per card type, CardShell, freshness rules, formatting
  lib/recommendations.ts    translates a station card into map stations; what is "current" on the map
  test/data.ts              test helpers built on the captured fixtures
```

Flow: `component -> useAgent -> agent.service -> api.ts -> /api/agent/*`. Components never build requests or ids.

## API

Paths are in `client/src/constants/apiRoutes.ts` (`API_ROUTES.AGENT`) and go through the same-origin `/api/agent` proxy, so the
driver's httpOnly session cookies reach the agent service.

| Call                                                              | Used for                                                                       |
| ----------------------------------------------------------------- | ------------------------------------------------------------------------------ |
| `GET /agent/conversations`                                        | the history list (newest first)                                                |
| `POST /agent/conversations`                                       | create a conversation (done lazily, when the first message is sent)            |
| `GET /agent/conversations/:id`                                    | one conversation with its latest 50 messages; `?before=<id>` = older           |
| `DELETE /agent/conversations/:id`                                 | delete a conversation (a 404 counts as deleted)                                |
| `POST /agent/conversations/:id/messages`                          | send a message (1 to 1000 characters); 130 s timeout                           |
| `POST /agent/conversations/:id/booking-proposals`                 | prepare a booking request for review (slot, battery levels, selected car only) |
| `POST /agent/conversations/:id/actions/:actionId/approve`         | the card's Approve: sends only the request's own `paramsHash`                  |
| `POST /agent/conversations/:id/actions/:actionId/reject`          | the card's Reject                                                              |
| `POST /agent/conversations/:id/walk-in-proposals`                 | prepare a walk-in request for review (the station and the selected car only)   |
| `POST /agent/conversations/:id/walk-in-actions/:actionId/approve` | a walk-in card's Approve: only the request's own `paramsHash`                  |
| `POST /agent/conversations/:id/walk-in-actions/:actionId/reject`  | a walk-in card's Reject                                                        |

`GET /agent/conversations/:id` also returns `actions`: the conversation's booking and walk-in requests (the open one and the latest
finished ones), told apart by `kind` (`booking` or `walk_in`). A kind this build does not know is left out; a known kind that is
malformed rejects the read. Booking and walk-in requests have their own routes and the hook sends each to its own by `kind`. Reading it is what makes the agent service settle an expired request or check an unknown outcome with EV Spot.

## How the conversation works

- **State** lives in `useAgent` (a `useReducer`), nothing else: no Redux, and no browser storage but the open chat's id. `MapHome` calls the hook once, so
  closing the panel keeps the conversation, a half-written message and any message still being answered.
- **Opening** the panel loads the list and, the first time, resumes the conversation this tab had open (its id is in
  `sessionStorage`). After logging out, being blocked or the session ending there is none: the next sign-in starts a new
  chat, and the earlier ones are in the history. A failed list load shows an error with Reload; Reload also does the
  first-time resume it missed.
- **Context.** Each new message carries the car in use, the driver's location and the selected station (an id, or an explicit
  `null` to clear it). It is read when the message is written and then frozen into the message's draft.
- **Sending.** `createMessageDraft` makes an id (`clientMessageId`) and the frozen payload. The message shows at once as
  "sending", with a typing indicator. One message at a time per conversation; the composer is off meanwhile and while a failed
  message waits for Retry or Discard, so a double press never sends twice.
- **Retry** resends the _same draft_: the same text, the same `clientMessageId` and the same context as the first attempt, even
  if the car, location or selection changed since. The server answers a repeated id with the stored answer (`replayed`).
- **Errors** become an `AgentError` (`toAgentError`). Retryable: no connection, timeout, busy (409), rate limited (429, with a
  countdown from `Retry-After`), unavailable (503), server (5xx). Not retryable: invalid input (400), forbidden or blocked
  (403), not found (404), closed (409). A message whose conversation is closed or gone can be moved to a new chat; any failed
  message can be discarded. The shared client already shows a toast for network failures and 5xx answers; the inline note then
  says only a short label (`toastShown`), so the same sentence is not shown twice.
- **Session.** A 401 is refreshed once by the shared axios client and the request repeated; a failed refresh or a blocked
  account (403 `ACCOUNT_BLOCKED`) signs the tab out, exactly as on every other screen.
- **Pagination.** The API returns 50 messages per page and no "more" flag, so "Show earlier messages" is offered while pages
  come back full. Older pages are put in front without moving the newest.
- **Stale responses.** Every load and send carries a token; an answer for a conversation or view the driver has since left is
  dropped, so it cannot overwrite a newer one.

## Cards

Every card is checked by Zod at the service boundary. An unknown type or a malformed card is dropped (recorded in `cardIssues`,
and the chat says some details could not be shown); the reply text always carries the same facts.

| Type                | Shown as                                                                                                    |
| ------------------- | ----------------------------------------------------------------------------------------------------------- |
| `stations`          | "Suggested stations": name, address, distances, price, power, owner's status; "Show on map" buttons         |
| `availability`      | "Charger records": what EV Spot _records_ per charger (free / in use / reserved), with the server's notice  |
| `slots`             | "Free slots": times written in the card's own time zone; a note that slots can be taken at any moment       |
| `comparison`        | "Station comparison": the server's values and "best at" labels; says only the compared stations are covered |
| `vehicle`           | the driver's car and what EV Spot does not record about it                                                  |
| `vehicle_required`  | asks the driver to choose a car in the car menu on the map (no control of its own)                          |
| `location_required` | asks the driver to allow location access (no control of its own)                                            |

Cards never calculate: no distances, prices, rankings or availability are worked out in React. A charger is never called
"available" or "verified": EV Spot has no live charger data, only owner-reported status and its own session and booking records.
There is no notice or clarification card in the API; those arrive as plain text.

**Freshness** (`cards/freshness.ts`): the latest station list is current until the server's own `resultsExpiresAt` (the client has
no time limit of its own; a null expiry never expires). Earlier lists are "superseded". Availability, slots and comparison cards
are superseded by a later card for the same station(s) (and, for slots, the same day). Expired and superseded cards stay in the
history, marked as such, with no map buttons and without availability claims.

## Booking requests

- **State comes from the request.** A request card shows whatever the request's `status` (and, when finished, its `failure.code`)
  says; nothing is inferred on the client. Its views: review, processing, expired, slot taken, details changed, insufficient
  balance, succeeded, unknown outcome, failed, rejected, superseded, cancelled (`components/cards/booking.ts`).
- **Approve and Reject** are offered only while the request is `proposed` and its server deadline (`expiresAt`, counted down on
  the card) has not passed. One click per request: a second click, even in the same tick, sends nothing, and both buttons are
  off while either is being sent or the server is sending it.
- **Refresh, unknown outcome.** A request being sent (`approving`) or with an `outcome_unknown` is read again (2 s, 4 s, 8 s,
  15 s, then every 30 s) until the agent service settles it. It is never sent again from the client.
- **Review again** (expired, details changed) prepares the same booking as a new request with the old request's own car; the
  driver reviews and approves it again.
- **Map.** `useAgent({ onBookingCreated })`: `MapHome` passes its `refreshBooking`, called once when a request approved in this
  session is made (straight away, or once an unknown outcome turns out to have succeeded).
- Requests are shown in time order among the messages (`components/messageRows.ts`).

## Walk-in requests

Same rules as booking requests (state from the request's status only, Approve and Reject only while it is `proposed` and inside
the server's deadline, one click per request, unknown outcomes read again and never sent again), with these differences:

- **Send again.** A walk-in still `outcome_unknown` after its deadline is no longer re-sent by the agent service on its
  own. The card says so and offers **Send again**, which is Approve with the same `paramsHash` and the same key, one click at
  a time: if the request had arrived it is found, never made twice.
- **Nothing is worked out on the client.** The card shows the agent service's snapshot (`walkIn`), its `warnings`, `notice` and
  `availabilityNotice`. There is no charger pick, slot, estimate, fee or wallet: a walk-in has none until the owner accepts.
  Availability is EV Spot's records of sessions and bookings (always worded "recorded"), never a live reading of a charger.
- **Views** (`components/cards/walkIn.ts`): review, processing, expired, details changed (the price moved: Review again),
  unavailable (car, station or connector no longer fits: nothing to retry), already active (it is on the map), succeeded
  (sent, owner still to accept), unknown outcome (checked, never shown as failed or sent), failed, rejected, superseded, cancelled.
- **Entry.** "Review walk-in request" on a current stations card row and a charger-records station (`ReviewWalkInButton`); it needs the
  map's selected car, prepares the request and sends nothing. Review again re-prepares the same station and car.
- **Map.** `useAgent({ onWalkInRequested })`: `MapHome`'s `showRequestedWalkIn` reads the driver's walk-ins and shows the one that
  was made on the existing walk-in card, once, when a request approved in this session was sent (straight away, or once an unknown
  outcome turns out to have succeeded). It only means "requested". No timer, no polling for the walk-in itself: the driver
  refreshes the map's card as before.

## Map integration (`MapHome`)

- `MapHome` calls `useAgent({ context })` and renders `AgentLauncher` (in `MapPanel`'s right-hand buttons) and `AgentPanel`.
- `useActiveRecommendations(agent.currentResults)` gives the suggestions on the map: the latest station list of the open
  conversation, unless it has expired. A newer list replaces it; an empty newest list clears it; an older message's list never
  comes back. It keeps no state of its own.
- `recommendationsFromCard` turns card rows into map `Station`s using the map's own `isValidStation` and `toStation`. A row without
  a usable position or name gets no pin and says so in its card. Connectors are never invented.
- The stations are merged into the map's station layer by id (`withRecommendations`): one marker per station, the map's loaded copy
  wins, and the map's refreshes do not remove them. They are drawn with a brand-colour ring and a number badge (`overlays.ts`,
  `pins.ts`; `MapCanvas` takes a `suggested` prop).
- **Selection** has one owner, `MapHome`'s `selected` station. Choosing a card ("Show on map") or tapping a pin sets it; the card
  and the pin both read it. Choosing a card also centres the map on the station ("Show all on map" frames every suggestion). On a
  phone the chat sheet then closes (it keeps its state). The selected station goes to the assistant with the next message.
- A suggested station the map has not loaded shows only what the card supplied, without Book and Walk here (they need the
  charger list) until the map loads it.
- While the panel is open, `MapHome` sets `data-agent-open` so the MapLibre credits sit outside the panel (`styles/theme.css`).

## Running it locally

```bash
mongod                                   # MongoDB (dev, port 27017)
ollama pull llama3.2:latest              # once
cd auth-service && npm run dev           # :4003, and in the same way the user, station, booking and wallet services
cd agent-service && cp .env.example .env && npm run dev   # agent service, :4002
cd client && npm run dev                 # web app, :5173
```

The client needs no new environment variables. Vite proxies `/api/agent/*` to `EVSPOT_AGENT_URL` (default
`http://localhost:4002`, see `client/vite.config.ts`) and every other `/api` path to the service that owns it. The agent
service's own settings (`MONGODB_URI`, `USER_SERVICE_URL`, `STATION_SERVICE_URL`, `OLLAMA_URL`, `OLLAMA_MODEL`, `AGENT_SERVICE_KEY`, ...) are in
`agent-service/.env.example`. In production, route `/api/agent/*` to the agent service on the same origin as the web app.

## Tests and builds

```bash
cd client && npm test                    # all client tests (the agent's are in this module)
cd client && npx vitest run src/modules/agent src/modules/map   # just these two modules
cd client && npm run typecheck && npm run build
cd agent-service && npm test             # the agent service (needs the test MongoDB on 27018, see TESTING.md)
cd e2e && npm test                       # browser journeys; 05 (assistant on the map), 06 (booking through the assistant)
```

Component tests use the captured fixtures and mock only the network functions (`vi.mock` of `agent.service`); no model is called.
`MapHome.agent.test.tsx` runs the real `MapHome` with the map canvas replaced (jsdom has no WebGL).
`05-agent-map.spec.ts` runs the real client and EV Spot API in Chromium with the agent service replaced by `e2e/support/fakeAgent.ts`
(the same captured answers); set `EVSPOT_SHOTS=<folder>` to also save screenshots. `06-agent-booking.spec.ts` runs the real
agent service too, with a scripted model, for the booking request journeys (see `TESTING.md`). To refresh the fixtures from a real agent
service: they are recorded exchanges, described in `services/fixtures/README.md`.

## Known limitations

- The reply text repeats what its cards show (the server sends one combined text); the text is kept as it is.
- A clarification ("which station?") is not stored with the message, so history shows it as ordinary text.
- Slots and availability cards have no server expiry; they show when they were made and are superseded by newer ones.
- Superseding only sees the messages that are loaded (the latest 50 plus any older pages the driver asked for).
- The map centres on a suggested station in the whole viewport, not the part left free by the side panel.
- Chat history is the server's; nothing is kept in the browser.
- Text only: no voice, no streaming, and no booking, walk-in or payment actions by the assistant (the model).
- "Pick another slot" after a slot was taken is a pointer to the slots list, not a button: asking for slots again is a chat message.
- A booking request has no driver car name: the agent service sends only the car id. A walk-in request has the car's label and connector.
- A walk-in request's card shows no address or distance (the agent service's availability read does not return them).
- Cancelling a walk-in is on the map's walk-in card, not in the chat; typed "cancel" only sends a message.
- The walk-in card on the map is refreshed once when a request is sent; later changes by the owner show when the driver presses Refresh or reopens the map.
- `refreshBooking` keeps the booking the map card already shows, if any (existing behaviour); a new booking shows there when the
  card had none.
