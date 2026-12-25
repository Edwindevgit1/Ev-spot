# Payment, charging status and stuck sessions: design (Phase 7)

**Storage now.** The booking, wallet, subscription and charging services keep their data in PostgreSQL. Where this page speaks
of MongoDB documents, updates or indexes for them, read rows, row-locked updates and unique indexes; the rules are the same.

**Where it runs now.** Bookings, walk-ins, their energy payments and the sweeps for them moved to
[booking-service](booking-service/README.md), with the same rules. Balances are kept by the
[wallet service](wallet-service/README.md); plans by the
[subscription service](subscription-service/README.md); commission and plan payments by the
[payment service](payment-service/README.md), which also runs the money report, asking the others for their records. The services
reach each other over HTTP, every money step carrying its key. The server this was first built in is gone; where
the text below says "the server", read the service that now does that work. Below, a sweep for
bookings or walk-ins that is said to run on `ORPHAN_SWEEP_INTERVAL_MS` runs on the booking service's `SWEEP_INTERVAL_MS`,
and the sweep for plan payments on the payment service's.

Status: **Phase 7 is built** (7-0, 7-cap, 7a, 7e, 7b, 7c, 7d, 7f). Sections 1 to 3 are kept as written when the design was made: **Found**
describes the code as it was before Phase 7, **Planned** the design. What was built is in the "as implemented" sections, which win
where they differ. The state tables and the sweep are collected in "Phase 7f" at the end.

Decisions already made for Phase 7: no agent-initiated payment (payment stays in the driver's UI); a new terminal status `written_off`; at most
three owner energy corrections, each with a mandatory reason, increases and decreases both allowed; any admin may write off, with a reason of at
least 10 characters; an optional `expectedAmountPaise` on pay requests; a 60-second payment-attempt lease used for crash recovery only; no
automatic business timeout, cancellation or write-off.

## 1. Where money moves today (Found)

| Money                                     | Written by                                                                          | Atomic?                                          | Idempotent?                                                       |
| ----------------------------------------- | ----------------------------------------------------------------------------------- | ------------------------------------------------ | ----------------------------------------------------------------- |
| ₹30 booking fee taken                     | `WalletService.payForRequest` (keyed bookings)                                      | balance and key entry in one wallet update       | yes: key entry fenced by generation, history line by `recordOnce` |
| ₹30 fee refunded (reject, cancel, expiry) | `refundBookingFee` + `refundObligation` on the booking, swept by `OrphanReconciler` | credit and "released" entry in one wallet update | yes                                                               |
| Booking energy paid                       | `BookingService.payForEnergy` → `WalletService.pay`                                 | the balance debit only                           | **no**                                                            |
| Walk-in energy paid                       | `WalkInService.pay` → `WalletService.pay`                                           | the balance debit only                           | **no**                                                            |
| Owner credited after a paid session       | `payOut` / `payOwner` → `CommissionService.split` + `WalletService.earn`            | no                                               | **no** (the commission record is unique; the credit is not)       |

`WalletService.pay` debits (atomic, never below zero), then writes the history line as a second write. There are no multi-document Mongo
transactions anywhere in the server (it must run on a standalone mongod).

### The ₹30 booking fee: where it actually goes (traced)

1. **Taken at booking.** The driver's wallet is debited. The owner is **not** credited then: between booking and completion the fee exists
   nowhere in the ledger except as the driver's debit.
2. **Credited to the owner in exactly two cases:**
   - **Completion.** `finishSession` (nothing due) or `payForEnergy` pays out `feePaise + consumedPaise` through `payOut`. Commission is
     taken once, on that whole amount, because the booking's status is `completed` (`bookings.service.ts`, `payOut`).
   - **A late cancellation the owner does not approve** (`decideCancellation`, `keepPaise = feePaise`). The fee is paid in full with
     **no** commission (`payOut` only splits when the status is `completed`; the code comment says a kept fee on a cancellation pays out in full).
3. **Refunded** on reject, cancel, expiry and approved late cancellation (through `refundObligation`).
4. **Never reversed or written off today.** A booking stuck in `awaiting_payment` leaves the driver's ₹30 debited and the owner uncredited.

Consequence for write-off: a written-off **booking** must still pay the fee out, or ₹30 leaves the ledger. A written-off **walk-in** has nothing
to pay out (no fee, nothing debited).

**Decision still open (needed before 7e, not before 7a):** does commission apply to the fee paid out on a written-off booking?

- **A (recommended):** yes, as at completion: commission on the fee, once. Needs `payOut`'s `status === "completed"` test to include `written_off`.
- **B:** no, as for a kept cancellation fee: the owner gets the fee in full.

### Commission records and walk-in sessions (Found; resolved for 7a)

- `commission_transactions.bookingId` has a unique index (`bookingId_1`) and `ref: "Booking"`. A walk-in's commission is stored with the
  **walk-in's `_id`** in that field (`WalkInService.payOwner` passes `{ _id: walkIn._id, … }`).
- **Does the unique index cover walk-ins?** In practice yes: the field holds an ObjectId, and ObjectIds from different collections do not
  collide (a timestamp, a per-process random value and a counter). It is not enforced across the two collections, and nothing marks which kind
  of session a record belongs to.
- **Gaps found:**
  1. No test covers a commission on a walk-in (none in `walk-in.e2e-spec.ts`, `walk-in-idempotency.e2e-spec.ts` or the subscription tests).
  2. `CommissionService.split` returns `alreadyProcessed: true` whenever a record exists. The record is created **before** the owner's wallet
     credit, so a retry after a crash between the two would see `alreadyProcessed` and never credit the owner. Recovery must read the record's
     `settlement` (`pending_owner_credit` means the credit is unfinished), not `alreadyProcessed`.
  3. The model's comment and `ref` say "booking" only. `adjustForRefund` has no callers.
- **Resolution for 7a:** keep `bookingId` unique as the session id (no index change, no data migration). Add an optional `sessionKind`
  (`"booking" | "walk_in"`, absent means booking) so records can be told apart in listings and tests, and correct the comments. Payout recovery
  resumes from `settlement`. Add a walk-in commission test as part of 7a.

## 2. Indexes (Found: schemas against live indexes)

Compared with `Model.schema.indexes()` against `collection.indexes()` for all 19 collections:

- on `evspot_e2e_test` (list only, no writes), and
- on a fresh `evspot_index_audit_test` after `Model.createIndexes()` (additive; never `syncIndexes`).

Both throwaway databases, on the throwaway mongod (port 27018). **Result: nothing missing and nothing extra in any collection.** Two caveats:
the e2e database is built with `mongoose.syncIndexes()` by its seed, so it is not independent evidence of what a long-lived database holds;
and no production database was inspected (none may be touched from here), so drift there is unchecked.

The indexes the payment code relies on:

| Collection                | Index                                                                                                                     | Notes                                          |
| ------------------------- | ------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------- |
| `wallets`                 | `{userId}` unique                                                                                                         | holds the balance and the embedded key entries |
| `wallet_transactions`     | `{userId, type, requestKey}` unique, partial on `requestKey` being a string                                               | `requestKey` is at most 64 characters          |
| `wallet_transactions`     | `{userId, createdAt: -1}`                                                                                                 |                                                |
| `commission_transactions` | `{bookingId}` unique                                                                                                      | see section 1                                  |
| `bookings`                | `{"refundObligation.nextAttemptAt", _id}` partial on `refundObligation.state = pending`                                   | the model for the planned payout sweep index   |
| `bookings`                | `{userId, clientRequestId}` unique partial; slot indexes (unique partial on `holdsSlot`); `{status, startsAt}` and others |                                                |
| `walk_in_sessions`        | `{userId, active}` unique partial on `active: true`                                                                       | one walk-in in progress per driver             |
| `walk_in_sessions`        | `{userId, clientRequestId}` unique partial; `{stationId, chargerIndex}` unique partial on `occupiesCharger`               |                                                |

**How the app builds indexes today (matters for 7a):**

- `server.ts` runs `Booking.syncIndexes()` at every start. That **drops any `bookings` index not declared in the schema**, so every new
  bookings index must be declared in the schema, never created by hand.
- Walk-ins use `ensureWalkInIndexes()`: `createIndexes()` plus a startup check that throws if the request-key index is missing. It never drops.
- Other models rely on Mongoose's default index creation (additive).

### Planned for 7a (not created)

All additive and partial, declared in the schemas: on both `bookings` and `walk_in_sessions`, `{ "payment.state": 1, "payment.claimedAt": 1 }`
partial on `processing`, and `{ "payout.nextAttemptAt": 1, _id: 1 }` partial on `pending`. A startup check like the walk-in one for the new
indexes. No index is dropped or changed. The existing unique `{userId, type, requestKey}` is reused (new key shapes fit 64 characters).

## 3. Payment attempt: the crash matrix (Planned)

One payment per session, so the idempotency key is derived from the session: `energy:<sessionId>`. Each step is a separate write that can be
repeated, and each leaves evidence the next attempt can read. The wallet marker is written in the **same atomic update** as the debit (as the
booking fee's key entry is); the history line alone (`recordOnce`) is never treated as proof.

| #   | Write                                                                                                                                                                                                                    | A crash after it leaves                                              | Who resumes, and how                                                                                                       |
| --- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ | -------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------- |
| S1  | Claim: `payment.state due → processing`, conditional update. Stores the frozen amount, revision, claim token, generation and `claimedAt`.                                                                                | Nothing taken.                                                       | A repeated pay takes over a claim older than 60 s (generation-fenced). The sweep releases it once no wallet marker exists. |
| S2  | Wallet: balance check, `$inc`, and the marker `energy:<id>` in one update.                                                                                                                                               | Money taken; marker present; no history line; session not completed. | Repeated pay or sweep: marker present means finish from S3. Never debit again.                                             |
| S3  | History line, `recordOnce` (`energy:<id>#debit`).                                                                                                                                                                        | Money taken, history missing.                                        | Next resumer writes it (idempotent).                                                                                       |
| S4  | Session: `processing → completed`, fenced by the claim token. In the same update: payment transaction id, and `payout.state = pending` with the gross amount.                                                            | Driver paid; owner not yet credited; the obligation is durable.      | The payout sweep and the next read of the session.                                                                         |
| S5  | Owner payout: commission record if on the commission plan, then the atomic owner credit with its own marker (`energy:<id>#earn`), then its history line. Resumes from the record's `settlement`, not `alreadyProcessed`. | Some of: record without credit; credit without history.              | Payout sweep or next read.                                                                                                 |
| S6  | `payout.state = done`.                                                                                                                                                                                                   | Harmless.                                                            | Repeating it changes nothing.                                                                                              |

**Invariants (each becomes a test):** the driver is debited exactly the amount due, once; the owner is credited exactly once; at most one
commission record per session; no balance below zero; a sweep run twice changes nothing; a retry never debits again once the marker exists.

The 60-second lease governs **only an unfinished payment attempt**. Expiry first checks the wallet marker: if money moved it completes the
attempt, otherwise it releases the claim. It never cancels, writes off, or changes the amount of a session.

## 4. Stuck payments: states and permissions (Done: 7e; see "Phase 7e: as implemented" below)

Walk-in is shown; a booking is the same with `ongoing` in place of `charging`.

```
awaiting_payment, payment.state = due
  ── owner corrects the energy (reason, max 3, amount > 0, within the battery cap) ──▶ due   (revision + 1, audited)
  ── driver pays: claim (S1) ──────────────────────────────────────────────────────▶ processing
  ── admin writes off (reason ≥ 10 characters) ─────────────────────────────────────▶ written_off   (terminal, active = false)
processing
  ── wallet debited and session completed (S2–S4) ──▶ completed   (terminal; payout pending)
  ── nothing debited (lease expired, or balance too short) ──▶ due
```

| Action                      | Driver                       | Owner                 | Admin         | Agent |
| --------------------------- | ---------------------------- | --------------------- | ------------- | ----- |
| Pay                         | yes, in the existing UI      | –                     | –             | never |
| Correct energy while `due`  | –                            | of their own stations | –             | never |
| Write off while `due`       | –                            | –                     | any admin     | never |
| Anything while `processing` | a repeat resumes the attempt | refused (409)         | refused (409) | –     |

- A session whose wallet marker shows money moved can never be written off; reconciliation completes it.
- `completed` is final: no refund or reversal in Phase 7.
- Audit: an append-only `payment.audit[]` on the session, written in the same atomic update as the change (time, actor and role, action,
  reason, before and after kWh and paise). No second write that could be lost.
- Driver protection: pay accepts an optional `expectedAmountPaise`; if it differs from the current amount the server answers 409
  `AMOUNT_CHANGED` and takes nothing. Callers that omit it behave as today.
- Adding `written_off` to the status lists means the agent's strict status enum (`agent-service/src/modules/evspot/evspot_api.py`) and the
  client's types must accept unknown statuses first (planned for 7e).

## 5. The walk-in energy cap (Done: 7-cap)

`OwnerWalkInService.finish` used to accept any amount above 0 up to 1000 kWh. It now applies the booking rule (`OwnerBookingService.complete`):
the energy delivered must be a finite number, not negative, and no more than the car's battery holds, compared **as the owner entered it,
before rounding to 0.01 kWh**. The cap is the battery size recorded on the walk-in when it was requested (`carBatteryKwh`). A walk-in still
needs some energy (more than 0 once rounded), as before; a booking still may end with none. The owner screen already limited the figure to the
battery size; only the server was out of step. The walk-in message now says so ("It can't be more than the car's battery holds").

Tests: `booking-service/test/energy-cap.e2e-spec.ts` runs both flows against the same boundary figures: 0.01 and exactly the battery size
accepted; 40.004, 40.01, 41, 1000, 1000.01, negative, text and null refused; 0 and 0.004 refused for a walk-in and accepted, ending the session
with nothing to pay, for a booking (existing behaviour, pinned). It also checks that nothing is saved on a refusal and that the cap is the
recorded battery size.

## 6. Out of scope for Phase 7

Agent payment tools or action kinds; automatic timeouts, cancellation or write-off; refunds or reversals after `completed`; live charger
telemetry (owner-entered start values are shown as station-reported estimates, never measured progress); Mongo multi-document transactions;
changes to the booking fee, tariffs, commission rules or subscriptions; destructive index changes; deployment and Phase 8.

## Phase 7a: as implemented

Code: `booking-service/src/energy-payments/` (engine, adapters, reconciler). Key `energy:<sessionId>`; wallet lines `#debit` / `#earn`.

**Payment:** `awaiting_payment` + payment missing/`due` → (S1 claim, `processing`, token, gen++) → (S2 atomic debit + wallet marker) → (S3 history line) → (S4 completion fenced by the claim token, which in the same update records `payout: pending`). Short balance: nothing moves, claim released to `due`. A claim older than 60 s is taken over by the next pay or the sweep; the sweep finishes it only if the debit marker (or history line) proves the money moved, otherwise it releases it and never takes money.

**Payout:** `pending` → commission record (`decideFor`, reused if present) → net persisted once → owner credit + marker (one atomic update) → history line → commission `markCredited` → `done`. Retried by the sweep with backoff (30 s doubling to 15 min).

**Commission identity:** `bookingId` stays the unique field; `sessionKind` marks walk-ins. **Indexes:** two partial indexes per collection, declared in the schemas, so `Booking.syncIndexes()` keeps them.

**Known limits:** no lazy resume on read; a settled marker is dropped after 30 days (see "Dropping old markers" under Phase 7f); `BookingService` keeps its old inline pay path when no engine is injected (tests only).

## Phase 7e: as implemented

Code: `booking-service/src/energy-payments/stuck-payment.service.ts`, `admin-payments.controller.ts` and `dto/`; adapters in `session-adapters.ts`; the engine's pay and claim in `energy-payment.service.ts`.

**API (all errors use the usual envelope; every change below is one atomic conditional update that also appends the audit entry):**

| Call                                                                   | Who                            | Body                                 | Result                                                                                                                                                     |
| ---------------------------------------------------------------------- | ------------------------------ | ------------------------------------ | ---------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `PATCH /owner/bookings/:id/energy-correction`, `/owner/walk-ins/:id/…` | owner of the session's station | `{ consumedKwh, reason (≥3 chars) }` | 200 with the owner detail. 400 bad kWh or reason. 404 not their station. 409 not awaiting payment, `PAYMENT_IN_PROGRESS`, `CORRECTION_LIMIT_REACHED` (3).  |
| `PATCH /admin/bookings/:id/write-off`, `/admin/walk-ins/:id/write-off` | any admin                      | `{ reason (≥10 chars) }`             | 200 `{ session: { id, kind, status: "written_off", writtenOffAt } }`. 400 reason. 404. 409 not awaiting payment, `PAYMENT_IN_PROGRESS`, changed meanwhile. |
| `PATCH /bookings/:id/pay`, `POST /walk-ins/:id/pay`                    | the driver                     | optional `{ expectedAmountPaise }`   | As before. A different amount than the one due: 409 `AMOUNT_CHANGED`, nothing debited or changed.                                                          |

**Audit (`payment.audit[]` on the session, append-only):** `at`, `action` (`energy_corrected` | `written_off`), `actorId`, `actorRole`, `reason`, `kwhBefore`, `kwhAfter` (corrections), `paiseBefore`, `paiseAfter` (a write-off leaves the amount unpaid: `paiseAfter` 0). Written in the same update as the change, never edited or removed. `payment.corrections` counts corrections.

**Race guarantees.** Every action's update filter requires: status `awaiting_payment`; `payment.state` missing or `due` (no attempt holds it); the amount and the payment revision that were read. A payment claim (S1) carries the same pins, so a correction and a claim cannot both succeed: whichever is written first makes the other's condition false. A claim made at an older revision, even at an unchanged amount, matches nothing. The driver is therefore only ever charged the amount frozen in a claim, and with `expectedAmountPaise` that amount is the one they confirmed. A write-off cannot pass a claim (refused while `processing`, and money having moved means a marker exists and the session completes instead); two write-offs, two corrections racing, or a write-off and a correction racing, produce exactly the winners the filter allows.

**Write-off money.** Walk-in: none. Booking: the update that writes the booking off also records `payout: pending` with gross = the ₹30 fee, so the existing engine pays the owner the fee once, with the normal commission once, resumable after a crash and retried by the sweep. The energy is never paid out and the driver is never debited for it. A booking with energy paid up front (older bookings) is refused with 409: that case would need a refund and is not settled by a write-off.

**Not done here (by design):** no owner or admin screens (the API is complete and tested); the driver screens only send the confirmed amount, handle `AMOUNT_CHANGED` and show the written-off state; the agent only reads `written_off` and has no payment, correction or write-off ability; no automatic timeout or write-off.

## Phase 7b: as implemented

Code: `booking-service/src/energy-payments/session-status.mapper.ts` and `dto/session-status.dto.ts`, used by the driver mappers `toBookingDTO` and `toWalkInDTO`. The two blocks are added to every driver booking and walk-in response (the lists, the creation responses and the request-close response). Nothing existing was removed or renamed.

**`payment`** (derived on the server from the session and its payment record): `status` is one of `not_due`, `unpaid`, `processing`, `paid`, `written_off`; `amountDuePaise`; `amountPaidPaise`; `amountWrittenOffPaise` (only when written off); `revision`; `amountBasis: "owner_entered"`.

| Session                                                                 | `status`      | `amountDuePaise` | `amountPaidPaise`                                     |
| ----------------------------------------------------------------------- | ------------- | ---------------- | ----------------------------------------------------- |
| Before charging finishes, cancelled, rejected, or ended with no payment | `not_due`     | 0                | 0                                                     |
| `awaiting_payment`, no attempt holds it                                 | `unpaid`      | the amount       | 0                                                     |
| `awaiting_payment`, an attempt holds it (`payment.state = processing`)  | `processing`  | the amount       | 0 (the money may have moved; only completion is paid) |
| `completed` with an energy payment                                      | `paid`        | 0                | the amount (the claim's frozen amount)                |
| `written_off`                                                           | `written_off` | 0                | 0                                                     |

`revision` is a stored, monotonic counter (`payment.revision`, `booking-service/src/energy-payments/payment-revision.ts`). It goes up by exactly one, in the same atomic update, whenever the authoritative amount changes: an owner correction, and an admin write-off (the amount due becomes "closed"). It never moves for a read, a payment attempt, retry, takeover or sweep, a payout step, the payment completing, or a refused action. A session never changed is at 0. A session from before the counter has no stored value and is read as its correction count (0 if never corrected), so the next change continues from there and the number never goes backwards. Each audit entry records the `revisionAfter` it produced. Every amount-changing update is pinned to the revision that was read (and a payment claim too), so concurrent changes apply one at a time and a stale one matches nothing. `paid` is reported only from the payment record, or (sessions from before payment records) a payment transaction; a charging state or a stray payment state never implies it.

**`charging`** (what the station recorded; there is no charger telemetry): `state` is `not_started`, `charging`, `finished`, `not_applicable` or `unknown`; `startedAt`; `finishedAt` (walk-ins record it; bookings do not); `estimate` once charging has started, with `startSocPercent`, `targetSocPercent`, `energyKwh` and `source`; `delivered` once finished, `{ energyKwh, source: "owner_entered" }`. No progress, percentage, power, remaining time or "current" figure exists anywhere in it.

**Where the estimate comes from differs by kind, and the DTO says so.** A walk-in's levels are entered by the owner when charging starts, so its `source` is `station_reported_estimate`. A booking's owner start records only the time: the levels and energy are the driver's own request at booking time, so its `source` is `booking_request_estimate`. Calling a booking's estimate owner-entered would be untrue. Before charging starts a booking still carries the request in its old top-level `socCurrent`/`energyKwh` (unchanged for compatibility), but `charging.estimate` is absent.

**Never in the response:** wallet markers, claim tokens, generations, idempotency keys, the audit, the payout, commission records, transaction ids. The mapper reads only the fields it returns, and a test scans every response for internal field names and for telemetry-like words.

**Clients.** The client's `Booking` and `WalkIn` types and the agent's schemas carry both blocks as optional and tolerant (unknown values stay strings; a malformed block is dropped without failing the session read). The agent only reads them: it gained no payment, correction, write-off or owner tool, and an unknown payment status, charging state or estimate source is kept as sent. The session's own `status` stays strict in the agent on purpose (existing tests pin it): a status it does not know is refused, so the agent says it cannot verify instead of guessing; its wording already falls back safely for an unknown status it was given earlier. Its conversational use of the fields, and its behaviour when the status read fails, are Phase 7c.

## Phase 7c: agent payment and charging status (as implemented)

The agent can now answer, read-only, about the driver's own payment and charging status, from the Phase 7b `payment` and `charging` blocks. It has no payment, correction, write-off or owner-control capability, and the model has no new tool.

**Design.** Status questions are answered by a deterministic route in the orchestrator (`preRouted: "session_status"`), not by a model tool. A fixed set of patterns (`sessionStatusQuestion`, `agent-service/src/modules/agent/orchestration/intent.py`) recognises a question about payment, amount due, charging, estimates, delivered energy or "my booking/walk-in/session status"; a message that asks the agent to _do_ something (pay, retry, correct, write off, start, finish, accept...) is never one. `SessionStatusReader` reads the driver's own bookings and walk-ins with the driver's own credentials (no session id is ever sent, so another driver's session cannot be named) and the reply is fixed wording built only from the server's values (`session_status_wording.py`). No model is called for it. The reader is given to the orchestrator by the composition root as two list-read functions; it is not in the tool registry, the model's catalog or `readApi`, so the existing architecture guards (the model can never reach a booking or walk-in read) are unchanged and unedited.

**Wording rules.** Paid only when the server's payment status is `paid`; charging never implies payment and payment never implies charging. Written off says nothing is due (any amount field on it is ignored; the amount closed is shown if sent). A value the server did not send is left out or said to be unavailable, never zero. An unknown status, state or source is said to be unrecognised and is not echoed or explained. A booking's estimate is "from your booking request, not entered by the owner" (`booking_request_estimate`); a walk-in's is "from the station, entered by the owner at the start" (`station_reported_estimate`); delivered energy is "as entered by the owner" (`owner_entered`). Estimates are shown only once charging has started; delivered energy only once finished. Nothing is called live, measured or verified, and every answer ends with a note that there is no live charger data and that the agent cannot take payments or control charging.

**Failure.** If either read fails (unreachable, timeout, 5xx, unreadable answer, refusal, or no reader wired) the reply is "I can't verify your current payment or charging status right now, so I won't guess...". It is distinct from "I can't see any bookings or walk-in sessions on your account" (nothing there) and from not-started and unknown states. An expired sign-in asks the driver to sign in again, as every other read does.

**Interaction with the request workflow.** A typed yes/no while a request is open, and "did my booking go through?" with a request on record, are answered exactly as before. A payment, amount or charging question is always answered from the session.

**Guard.** The model's own sentence may not carry a status: words such as owe, due, unpaid, processing, written off, delivered, estimate, finished, settle, ready, done, succeeded were added to the claim words. This was added after the real-model evaluation showed the model volunteering "You don't need to settle up" and "Your car is ready to go" on rephrased questions.

**Limitations.** Recognition is by patterns: a status question in unusual words is not routed, and the model (which has no status tool) answers without a status, safely but unhelpfully. A message that mixes a station search with a status question is answered as a status question only. With a request on record, a generic "check my booking status" still means the request (payment/charging words mean the session). Up to the 4 newest sessions are shown. A booking has no finish time. No UI card was added (7d).

## Phase 7d: driver, owner and admin screens (as implemented)

The screens show what the server decides; they price nothing, decide no eligibility, and show no success before the server confirms. No new payment or payout rule was added. Three additive, read-only server surfaces exist because no API gave the screens this data.

**Server (read only):**

- `energyCorrection` on the owner booking and walk-in detail DTOs (`owner-payment-view.ts`): `{canCorrect, blockedReason?, used, max: 3, currentKwh?, currentPaise?, history[]}`. `canCorrect` is the same condition the correction enforces (awaiting payment, nothing owed is not zero, no attempt holding the session, fewer than 3 used). History entries carry `at`, `by` (`owner` or `support`), `action`, the owner's own `reason` (never an admin's reason or identity), kWh and paise before and after. No actor ids, wallet markers, claims, keys or payout fields.
- `GET /owner/{bookings,walk-ins}/:id/energy-correction/preview?consumedKwh=` returns `{currentKwh, currentPaise, proposedKwh, proposedPaise}`. It uses the same checks as the correction (`StuckPaymentService.priced`, shared so they cannot disagree), is owner-scoped (another owner's session is a 404), and writes nothing.
- `GET /admin/payments/attention` (admin router only) lists bookings and walk-ins awaiting payment, oldest first, capped at 100 with a `truncated` flag: kind, id, booking reference, driver name, station name, `payment {status: unpaid|processing, amountDuePaise, revision, corrections}`, `awaitingSince`, `processingSince?`, and server-computed `canWriteOff` with `writeOffBlockedReason` (`payment_in_progress`, `prepaid_needs_review`). Only the driver's display name is read.

**Driver:** `modules/payment/` holds the pure view helpers (`resolvePayment`, `chargingView`), the guarded hook (`useEnergyPay`: a ref lock so a second click in the same moment sends nothing, the displayed amount is sent as `expectedAmountPaise`, `AMOUNT_CHANGED` reads the session again and explains, as does any other conflict (409), nothing is retried) and the shared panels. Pay exists only for `unpaid` on a session awaiting payment with an amount due; processing, paid, written off, not due, and any status the client does not know show no Pay. A server without the payment block is read the old way. Charging info is the station's record (estimate with its source label, delivered energy "Entered by the owner"), never live data. Used by My Bookings, My Walk-ins and both map cards.

**Owner:** `EnergyCorrection` on both detail pages: the action appears only when `canCorrect`; the owner enters kWh, asks the server to price it, sees current and new amounts, gives a reason of 3 or more characters, and only then can send; history and "n of 3" are shown.

**Admin:** `/admin/payments` ("Payments needing attention", sidebar entry): list, Write off only where `canWriteOff`, a confirmation saying the driver is not charged and the station is not paid for the energy, a reason of 10 or more characters, conflicts (409) shown with the list read again. The booking fee rule is the server's (7e); the client implements none of it. No polling anywhere: data is read on open, on Refresh, and after an action.

**Not done here (known limits):** the map cards keep their existing AMOUNT_CHANGED toast wording and do not keep the "changed from" note the list screens show; no automatic payment timeout, no refund of prepaid legacy bookings, no charger telemetry, no agent payment or owner-control tools.

## Phase 7f: integration audit, state tables and the sweep

### A claim released while its attempt was only stalled (found and fixed in 7f)

A claim is released when its 60-second lease has passed (the sweep), or when a later attempt that took it over finds the balance short.
The earlier attempt may not be dead, only stalled between the claim and the debit. Before 7f it could wake up and debit anyway: after
an owner correction it took the old amount, and after a write-off it charged a driver for a closed session.

The fix is a fence in the driver's wallet, where the debit is decided. **Before any claim goes back to `due`**, the wallet records that
attempts of that generation (`payment.gen`) or older may no longer debit (`energyFences`), in one atomic update that applies only while
there is no debit marker. The debit's own filter refuses a fenced generation. So exactly one of the two happens: the money moves (the
claim is then never released; the sweep completes it) or the claim is released (the stalled attempt takes nothing and answers 409).
A later claim has a higher generation and is not fenced. The entry is removed when the payment is finished; for a session written off it
stays. Additive field, no migration, no new business rule. Tests: `booking-service/test/stale-attempt.e2e-spec.ts`.

### Dropping old markers

A settled marker (its payment, payout or refund is finished) is dropped by the next energy write to the same wallet once it is 30
days old. The history line does **not** protect the money after that: it is deduplicated, but it is written after the balance has
moved. A worker that stalled before its write could therefore wake up, find no marker, and debit the driver or credit the owner or
driver again, with history still showing one line. Settlement also removes the key's fences, so nothing else stopped it.

The guard is two numbers on the wallet, checked in the same atomic update as the balance:

- `markerSeq` counts settlements; a settled marker keeps its number (`settledSeq`).
- `markerFloor` is the highest number of any marker dropped so far.
- A worker notes `markerSeq` **before** the read that says the money is still owed (the claim for a debit, the payout for a credit,
  the booking for a closure refund) and shows it when it writes. A lower number than the floor means a marker it needs may be
  gone: nothing moves. Anything settled after that read has a higher number than the one noted, so this cannot be missed.

A refused debit answers like a released claim (409; the sweep releases the claim, the driver pays again). A refused credit leaves the
payout or refund owed for the next sweep. Both can happen without real danger when an old, long-unfinished payment of the same
wallet is settled and dropped while a worker is in flight. A marker settled before these fields existed is numbered by one write
and dropped by a later one. The fields are optional; no migration. **An old server still drops markers without raising the floor**, so
the protection is complete only when the last old server has stopped, and it does not repair a repeat that already happened.
Tests: `booking-service/test/marker-retention.e2e-spec.ts`.

### Payment states (`payment.state` with the session status)

| Session status     | `payment.state` | Meaning                                  | Next                                                                  |
| ------------------ | --------------- | ---------------------------------------- | --------------------------------------------------------------------- |
| `awaiting_payment` | missing / `due` | the driver owes; no attempt holds it     | claim → `processing`; correction → `due`; write-off → `written_off`   |
| `awaiting_payment` | `processing`    | one attempt holds it (token, generation) | debited → `completed`; nothing debited (short, or lease over) → `due` |
| `completed`        | `done`          | paid; final                              | the payout                                                            |
| `written_off`      | as before       | closed by support; final                 | booking only: the fee payout                                          |

### Payout states (`payout.state`)

| State     | Meaning                                                           | Next                                             |
| --------- | ----------------------------------------------------------------- | ------------------------------------------------ |
| missing   | nothing is owed to the owner yet                                  | the completion (or booking write-off) records it |
| `pending` | owed; written in the same update as the completion or write-off   | commission, credit, history, then `done`         |
| `done`    | credited once, commission once; `settleMarkers` until tidied away | final                                            |

### The sweep (`EnergyPaymentReconciler`)

Runs in the server process every `ORPHAN_SWEEP_INTERVAL_MS` (default 60 s; 0 turns it off) and skips a tick while a pass is running.
All retry state is in the database, so a restart loses nothing. Each pass, for bookings and walk-ins, up to 50 of each:

1. **Stale claims** (`processing`, older than 60 s, and due for another try): if the wallet shows the debit, take the claim over and
   complete; otherwise fence and release it. It never takes money.
2. **Unsettled markers** of finished payouts are tidied.
3. **Pending payouts** that are due are applied, with backoff (30 s doubling to 15 min).

It never cancels a session, changes an amount or writes anything off. A short balance is not retried: the driver pays again.

**Failing claims do not block others.** Before each try the sweep pushes `payment.nextRecoveryAt` out (30 s doubling to 15 min), with
an update that only one worker can win and that leaves the claim token, generation and `claimedAt` alone. Claims never tried sort
first. Before this, 50 claims that always failed stayed the 50 oldest and filled every batch. Marker tidying moves through its
backlog with an in-memory cursor, which starts over after a restart.

### Limits left as they are

- Wallet top-ups are still a plain credit outside this engine: a crash in between leaves one without its line. (The booking fee
  and plan payments were too; see "Booking creation fee: crash safety" and "Plan payments: wallet and gateway".)
- `BookingService` still has its old inline pay path for when no engine is injected (unit tests only; production always injects it).
- For energy payments and payouts, crashes and stalls are simulated in tests with the engine's step hook and clock; old and
  new servers side by side were checked by hand. Only the plan payment tests kill a real server process
  (`payment-service/test/crash-*.e2e-spec.ts`).

### Closure and completion money (7f follow-up)

Cancelling, rejecting, expiring or completing a booking moves money besides the energy payment. Each debt is now recorded **in the same
update that changes the status**, then applied at once; if that fails or the process dies, a sweep applies it. The rules (who gets
what) are unchanged.

| Owed                                                                                   | Record                        | Applied once because                                         | Retried by    |
| -------------------------------------------------------------------------------------- | ----------------------------- | ------------------------------------------------------------ | ------------- |
| Keyed booking's fee back (agent bookings)                                              | `refundObligation` (existing) | the wallet's hold for the key                                | orphan sweep  |
| Any other refund: bookings made without a key, unused prepaid energy of older bookings | `closureRefund` (new)         | wallet marker `closure:<bookingId>`, written with the credit | orphan sweep  |
| Fee kept on a rejected late cancellation                                               | `payout`, `netPaise` preset   | wallet marker `energy:<bookingId>#earn`; no commission       | payment sweep |
| Owner's earnings when an older booking completes with nothing to collect               | `payout`                      | the same; commission once, as for any completed session      | payment sweep |

Bookings closed before this have neither record and are never paid by a sweep. Money already lost to a crash there is not repaired
automatically. A crash after the refund is marked done but before its marker is tidied leaves one small marker in the wallet.

### Rolling out

No data migration. New: `closureRefund` with one partial index (built at startup); `energyFences`, `markerSeq` and `markerFloor` on
wallets and `settledSeq` on their markers, all optional.

- **Old server = the Phase 7 engine without these changes** (commit `ccd6e7d`): **do not run both at once, and do not roll back to
  it.** Stop every old server, then start the new ones. Run side by side against one database, an old server:
  drops booking-fee entries beyond the newest 200 on its next booking fee for that wallet (a late worker can then take a fee twice);
  drops settled energy markers without raising `markerFloor` (a stalled worker can then debit again); debits past `energyFences`;
  gives a fee back without fencing the booking id; puts `expiresAt` on `processing` request records, so they can expire; keeps
  `owesLines` and the earlier `at` when it retakes a released fee (the new reconciler then writes a refund line for a fee still
  held); fails to write the history line for a 64-character request key after taking the fee; and removes the `closureRefund`
  index at start-up (speed only; the new server rebuilds it). Nothing the new server writes can stop an old one doing these.
- **Old server = before Phase 7**: do not run both at once. Its energy payment does not use claims or markers, so it and the new
  engine can both debit one session. Stop every old server, then start the new ones.
- **Plan payments** (added after these): `ccd6e7d` charges a plan without a key or marker, does not note the payment on the
  subscription, and applies a gateway capture without checking its amount, so beside a new server a month can be paid twice. Stop
  it first here too. The new server also builds the money indexes before it takes requests, and does not start if one cannot be
  built (the list is in [payment-service/README.md](payment-service/README.md#required-indexes)).
- **Order:** deploy the server first; the client and agent service need no change for this. Before rolling back, check for
  `closureRefund.state: "pending"`: an old server will not apply those (they wait, and are applied when a new one runs again).
- **Rolling back past Phase 7:** first make sure no booking or walk-in has `payment.state: "processing"` or `payout.state: "pending"`, and
  no booking has a pending `closureRefund`; then stop every server before starting the old ones. A half-finished payment can otherwise
  be charged a second time by the old server.

Checked in the final audit with the real old (`ccd6e7d`, `0158386`) and current servers as separate processes on one throwaway
database: the double charge with `0158386`; `ccd6e7d` leaving `closureRefund` alone, paying a preset payout once, dropping the new
index at startup (rebuilt by the next new server); and pending work surviving `kill -9`.

**Watching for stuck work.** See "Operational visibility" below.

### Scheduled expiry

`expireStale` ran only when bookings were read (the two booking lists, the owner's booking page and the taken-slots lookup); it was
written as lazy clean-up and nothing called it on a timer, so a refund could wait until somebody looked. `ExpiryReconciler` now also
runs it every `ORPHAN_SWEEP_INTERVAL_MS`. The rules are the same method: an unanswered pending booking is rejected and refunded in
full, an unanswered late cancellation is approved; nothing else is cancelled. Reads still run it.

Each closure is a conditional update, so jobs, reads and several servers close a booking once, and only the winner notifies. A booking
that cannot be closed records `expiryFailure` (attempts, times, reason), waits (30 s doubling to 15 min) and no longer stops the rest
of the batch or fails the read request.

### Operational visibility

Each failed try is stored on the booking or walk-in and logged with entity, id, obligation, attempts and reason. Nothing is ever
marked done because it failed.

| Obligation               | Recorded in                                                                |
| ------------------------ | -------------------------------------------------------------------------- |
| Driver refund            | `closureRefund.attempts`, `lastAttemptAt`, `lastError`                     |
| Keyed booking-fee refund | `refundObligation.attempts`, `lastAttemptAt`, `lastError`                  |
| Owner payout             | `payout.attempts`, `lastAttemptAt`, `lastError`                            |
| Payment claim            | `payment.recoveryAttempts`, `recoverySince`, `lastRecoveryAt`, `lastError` |
| Unanswered booking       | `expiryFailure`                                                            |

A reason is the error's class and database code plus the first line of its message with documents, quoted values, URLs, emails, ids,
tokens and long numbers removed (`src/sweeps/sweep-failure.ts`). No amounts, names or credentials are logged.

**Finding what is stuck** (needs database access; there is no admin screen for this):

- Logs: `Obligation failed, will retry` (warn), and `Obligation stuck` (error) from the fifth attempt.
- `npm run obligations:report` in `booking-service/` lists every open refund, payout, claim and unanswered booking, oldest first. `STUCK` means
  owed for 15 minutes (`--stuck-after=<minutes>`) or five attempts. Exit code 2 when anything is stuck, so a scheduled job can alert.
  `--stuck-only`, `--json`. It only reads.

The report does not cover leftover wallet markers (no money owed), orphan-booking clean-up failures (logged only), top-ups or
subscription payments. It does list booking fees not yet settled. Obligations skipped because `ORPHAN_SWEEP_INTERVAL_MS=0` show up in
the report by age, not in the logs.

The new fields are optional and additive: no migration, no new index. An old server ignores them.

### Booking creation fee: crash safety

**Before.** A booking without a key (the web app) debited the wallet, wrote the line and inserted the booking as three unrelated
writes. Nothing recorded the intent. A keyed booking (the agent) was retry-safe, but a fee taken by a server that then died stayed
held if no retry ever came.

**Shared path.** Every booking now goes through the keyed path. No second mechanism:

- The web app sends a `clientRequestId`, kept for the same booking details until it has an answer.
- A request without a key (an old web client, another caller) gets one made by the server. It is used for the request record and the
  wallet hold only. The booking stores no key, so its contract and its closure (`closureRefund`) are unchanged.

**State** (`booking_requests.state` with the wallet's `requestHolds` entry for the key):

| Request               | Hold            | Meaning                                | Leaves by                                        |
| --------------------- | --------------- | -------------------------------------- | ------------------------------------------------ |
| `processing`, leased  | none            | claimed, no money moved                | take the fee; refuse; lease ends                 |
| `processing`, leased  | `held`          | fee taken, booking not yet settled     | save and settle; refuse and release; lease ends  |
| `processing`, expired | `held`          | nobody owns it                         | a retry takes over; after 10 min, the reconciler |
| `done`                | `settled`       | booked; final                          | the booking's own closure rules                  |
| `failed`              | `released`/none | refused; fee back                      | the same key may start again, under a new id     |
| `closed`              | `released`/none | no booking exists and none will; final | nothing                                          |

**Database updates and indexes.** A hold gains `at` (when the fee was taken; kept on takeover), `bookingId`, `owesLines`,
`attempts`, `retryAt`, `lastError`, `lined`. No new index: the scan reads wallets with a held or unfinished hold, on the existing
collection; add one if that ever gets slow. No migration.

**Retention.** Nothing that stops an old worker expires:

- A fence is kept for good. Nothing limits how long a stalled worker can wait before its insert, so any expiry would let that
  insert through. A fence is one small document per refused or abandoned request (the create route is rate limited).
- A request record gets `expiresAt` (30 days) only when it is resolved (`done`, `failed`, `closed`). While `processing` it stays,
  so `close` can never answer `closed` over a claim that may still book. A takeover or restart removes the date again.
- A wallet's `requestHolds` entry is kept for good. Until now the oldest beyond 200 were dropped, and to a late worker a dropped
  entry was an unused key: a stalled request took the fee again (history, one line per key and cycle, showed one), two stalled
  refunds could both credit, and a key used again restarted at cycle 0, so its old refund line made the new booking look unfunded
  or already refunded. An entry is about 130 to 160 bytes; MongoDB's 16 MB document limit is far off for any real driver
  (measured: about 123,000 entries, after which new fees, energy debits and energy credits on that wallet fail, moving
  nothing), but the wallet document, which also holds fences and energy markers, now grows with use, and booking slows as it does
  (service call median on a local database: 1.5 ms empty, 32 ms at 10,000 entries, 175 ms at 50,000).
- Entries an earlier server already dropped cannot be put back. A new fee for such a key counts its cycle on from the history
  lines. **An old server still drops entries**, so the protection is complete only when the last one has stopped.
  Tests: `booking-service/test/hold-retention.e2e-spec.ts`.

**The reconciler** (`HoldReconciler`, every `ORPHAN_SWEEP_INTERVAL_MS`). For each hold `held` for 10 minutes or more:

1. A leased `processing` request is a live creation claim: skip.
2. A booking with the hold's booking id, or the driver's booking with this key, exists: settle the hold. Never refund.
3. Take the request over with a conditional update on its generation (one winner), and move the hold to the new generation, which
   refuses the old worker's settle and release.
4. **Fence the booking id:** insert a tombstone `{_id: bookingId, voidedRequest: {at}}` into `bookings`. `_id` is unique, so exactly
   one of the booking and the tombstone can ever exist. If the booking won, go to 2.
5. Mark the request `closed`.
6. Release the hold and credit ₹30 in one wallet update that also notes the history lines are owed; write them; clear the note.

The tombstone has no user, station or status, so no booking query returns it. It is never removed. Standalone MongoDB
has no transactions across collections; this is what makes "no booking after this refund" one atomic decision.

**One rule for every refund of a creation fee.** The booking id is fenced first, then the money moves. A refusing request (slot
taken, the driver already booked, station or car no longer bookable, too little money) does this too, even when it holds nothing,
and only then marks the request refused. So once a fee has been given back, or a request refused or closed, no worker with an older
claim can save its booking: its insert meets the fence. A stalled worker that took the fee after the refusal finds the fence and
gives it straight back. A request moves to a new booking id only after the old one is fenced. If the booking got there first, the
fee stays with it; if the id cannot be fenced, nothing is given back.

**Save errors.** If the insert reports an error, the server first looks for the booking by its id. Found: it was saved, carry on, no
refund. Not found: unless the database definitely refused it (a taken slot), fence the id before refunding, so a write still on its
way cannot land afterwards. If even that cannot be done, the fee stays held for the reconciler. A retry that meets a fenced id
moves its request to a new id.

**Crash windows**

| Process stops                                   | Recovery                                                              |
| ----------------------------------------------- | --------------------------------------------------------------------- |
| after the claim, before the debit               | nothing moved                                                         |
| after the debit, before its line or the booking | a retry finishes it; else lines written and ₹30 returned after 10 min |
| after the insert, before settle or the response | retry replays it; the reconciler settles; never refunded              |
| reconciler: after the fence, before `closed`    | the next pass repeats; a retry may still finish under a new id        |
| reconciler: after `closed`, before the credit   | the next pass credits                                                 |
| reconciler: after the credit, before the lines  | the next pass writes them                                             |

**Limits**

- A server from before this gives fees back without fencing. While one is still running, its refusal can be followed by a stalled
  insert; the orphan clean-up then cancels that booking, with nothing charged (only for requests that carried a key).
- Holds with no `at` (written before this, or by an old server) are never released automatically. `obligations:report` lists them.
- After an automatic release the key is closed: the same request sent again answers `REQUEST_CLOSED` and the web app starts a new one.
- The release happens on the first pass after the 10th minute, so between 10 and 11 minutes with the default interval.

## Plan payments: wallet and gateway

**Invariant:** for one subscription and month (`initial`, or the expiry a renewal adds to) at most one payment from either method
is applied, and every successful capture is applied, returned or (real money) recorded as owed, and stays on record.
(`WalletPlanPayments`, in `payment-service/`; the month is decided by `PlanPaymentsService`, in `subscription-service/`)

The subscription decides: one update activates or extends it only while the month is still due, and notes the payment there
(`appliedPayments`). A payment that comes second is noted as refused (`refusedPayments`) and its money goes back.

**Wallet.** Record (reference `wallet:<owner>:<subscription>:<period>:<attempt>`, unique) → debit with the marker
`plan:<paymentId>` in the same wallet update, then its history line → plan → revenue line, once → `paid`.

**Gateway** (API only; the app's screens pay from the wallet). An order stores its month (`period`), amount, `currency` (INR) and
`mode`, and is reused only for its month.

A capture is acted on only from the gateway's signed report, and only when it names a known order and carries exactly the
order's `amount` (paise) and `currency`. The checkout call's signature covers no amount, so it applies nothing: it answers 202
and waits for the report (if the report came first, it answers with the result). A gateway payment id belongs to one record for
good (`gateway_payment_claims`). Then:

1. the capture is saved on the record first (`capturedAt`, `providerPaymentId`), also when the record had failed;
2. then plan → revenue → `paid`, the same steps as the wallet;
3. or, if the month is gone, the money is returned to the wallet once (`gateway:<paymentId>#refund`) and the record closed as
   `failed` with `returnedAt`. This goes by the **order's** `mode`, whatever the configuration says now: money not marked
   `simulated` is never moved, and stays captured and unreturned for a manual refund.

A further capture on the same record (`extraCaptures`) buys nothing and is returned the same way, once each. The webhook answers
200 only once the capture is applied, returned, recorded as owed or kept for review; otherwise the gateway must repeat it. The checkout call
answers 409 `PAYMENT_NOT_APPLIED` for a capture that bought nothing.

**Kept for review** (`gateway_capture_reviews`, one row per order, payment id and reason; no money moves): an unknown order, a
report naming no order or payment, a wrong or missing amount or currency, a payment id another record has, a wallet reference,
and a checkout result the gateway has not confirmed. The reconciliation report lists them (`gateway_capture_for_review`). A
read-only database user for the report needs `find` on this collection. There is no screen to resolve them.

An open order does not block a wallet payment, so a card can be charged for a month the wallet already bought; it is returned.
An order from before orders stored their month is applied to a renewal only if nothing else was bought on that plan since.

**Recovery.** Nothing is undone on an error: the record stays `created`. It is finished by the next wallet request (which first
finishes waiting captures, rather than charging), by the gateway repeating its call, or by the sweep (`WalletPlanReconciler`,
on the payment service's `SWEEP_INTERVAL_MS`, after 60 seconds). A wallet record that took no money is given up, its debit fenced first. A very
late worker is refused by the fence or the wallet's marker floor. A sweep takes up to 50 payments: those never tried first,
then the longest since a try. Each try is noted (`recoveryTriedAt`) before it is made, so payments that keep failing go to the
back and cannot keep others out. `updatedAt` is left alone, so the report still sees how old they are. With `SWEEP_INTERVAL_MS=0` a stopped payment waits for
a request or a repeat; an owner who never returns stays charged until the sweep is on.

The reconciliation report names captures that are neither applied nor returned, and returns with no history line.

**Not covered.** A capture that was never saved depends on the gateway sending it again (there is no real gateway to test that
with). A real gateway's report would have to carry `amount` and `currency` in this form, or be adapted. Money dropped or marked
`paid` without a plan by older code is not recovered, nor are wallet payments with references of the form `wallet_<id>`.

## Simulated and real money

There is no payment gateway yet, so no money in the app is real. `PAYMENTS_SIMULATED=true` turns on the things that
pretend otherwise: test wallet top-ups (drivers and owners), test plan payments and the public development signing secret.
It is off unless set, the wallet and payment services refuse to start with it in production, and the payment service refuses
that secret whenever simulation is off. The tests set it; a local `wallet-service/.env` and `payment-service/.env` have to as
well.

- **Mode.** While simulation is on, the payment service stores `mode: "simulated"` on every plan payment and copies it to the revenue
  line. No request can send it. `"live"` is reserved for a real gateway and nothing writes it. A record with no mode was made
  before this, or with simulation off from a balance that was already there: it is **unclassified**, never real. Old records
  are not rewritten, and nothing is inferred from payment references.
- **Admin figures.** Fixed-plan revenue, the revenue wallet and commission earned add up live records only. Simulated and
  unclassified totals are shown apart, as are paid payments that have no revenue line. A commission record gets `mode:
"simulated"` when it is taken while simulation is on; older ones are unclassified.
- **Gateway routes.** Test, verify and webhook refuse a payment made from the wallet.
- **Access.** A simulated plan gives the same access and commission terms as before. Access does not look at the mode, so
  a database used with simulation on should not be carried into a real launch.

## Revenue recovery

`npm run revenue:recover` in `payment-service/` lists paid plan payments with no revenue line, and
with `--apply` adds lines. Older code marked a payment `paid` before activating the plan, so a line is added only where the
plan shows that the payment bought the month: it lists the payment in `appliedPayments`; or, to the millisecond, its
`startDate` (first month) or `expiryDate` (renewal) is the payment's; or a later renewal began where the payment's month
ended. Two paid payments for one month, a payment the plan refused, and anything else are left alone for a person. One line
per payment (unique index, which `--apply` checks for), dated at `paidAt`, with the payment's `mode` and `recoveredAt`.
Running it again, or twice at once, adds nothing more.

## Reconciliation report (read only)

`npm run reconcile:report` in `payment-service/` compares stored records with each other (`src/services/reconciliation/`).
It reads `payment_db` itself and asks the wallet, booking and subscription services for theirs, so they must be running. It
only reads: it repairs and refunds nothing and builds no index. Exit code 2 means a confirmed discrepancy, 1 that the report was
not made. Options: `--json`, `--confirmed-only`, `--grace=<minutes>` (default 15), `--require-read-only`,
`--max-records=<n>`.

| Check                           | What it compares                                                                                                           |
| ------------------------------- | -------------------------------------------------------------------------------------------------------------------------- |
| `wallet_balance`                | Each balance with all its credits minus all its debits (wallets start at zero)                                             |
| `duplicate_subscription_charge` | Paid plan payments of one owner whose months overlap                                                                       |
| `payment_without_activation`    | Paid payments with the plan they buy; each wallet plan charge with its own payment record                                  |
| `activation_without_payment`    | Started plans with paid payments covering all their time (fixed) or accepted terms (commission)                            |
| `session_records`               | Booking fee, energy debit, refunds, payout, commission and revenue records, and the wallet's own markers, with the history |

**Confirmed** means two separate readings both found records that contradict each other, none of them written within the grace
period. **Ambiguous** means unfinished work may still complete them, the records changed while they were read, the record may
be too old to say, or the fault is inferred. One fault can show under several codes, so amounts are not to be added up across
them.

### Owner credits from the first walk-in code

That code credited the owner with no session id and no request key. Where a commission record names the credit, that is the
link. Otherwise the report infers one only when all of these hold: same owner and exact amount; the credit comes after both
the driver's debit that the walk-in names and the walk-in's completion, within 5 seconds of the debit; the walk-in has no
other fitting credit; and the credit fits no other walk-in. A walk-in whose debit cannot be shown still counts as a rival.
Inferred matches are listed apart from findings, with their evidence: they are not proof, and nothing is written. More than
one reading is reported as `payout_match_ambiguous`.

### Running it against production

1. Make a user that can only read `payment_db`, and use it for this and nothing else:

   ```js
   // in mongosh, on the admin database
   db.createUser({ user: "reconcile", pwd: passwordPrompt(), roles: [{ role: "read", db: "payment_db" }] });
   ```

   `find` on the four collections the report reads there is enough, if a narrower custom role is wanted
   (`reconcile-permissions.e2e-spec.ts` lists them and runs the report that way).

2. Pass that user's URI as `MONGODB_URI` (the environment takes precedence over `payment-service/.env`) with
   `--require-read-only`, and give the addresses of the wallet, booking and subscription services with
   `INTERNAL_SERVICE_KEY`. The script asks the database what the user may do and does not start if it can write, or if the
   database has no authentication. The other services' records come from their read-only operations.
3. It reads whole collections, twice when it finds something. Add `readPreference=secondaryPreferred` to the URI on a replica
   set, or choose a quiet hour.
4. Keep the output private: it has user and record ids with amounts.

### Snapshot limitations

No transaction or snapshot read is used, so one reading can see a booking before a cancellation and its history after it.
The second reading is what stops that being called confirmed. It leaves these:

- A wallet or record written every few minutes is always "recent", so a real fault in it stays ambiguous. Run it in a quiet hour.
- Records written by a server whose clock is behind by more than the grace period look old. The second reading still applies.
- On a secondary, replication lag only delays what is seen.
- The scanned counts and findings are from around the start time, not one instant.

### Size and time

Measured on an 8 GB laptop with a local MongoDB 8.0, Node 24 (heap limit 2.2 GB), bookings of three lines each:

| Bookings (history lines) | Nothing wrong | With findings (two readings) | Peak memory   |
| ------------------------ | ------------- | ---------------------------- | ------------- |
| 10,000 (31,000)          | 1 s           |                              | 0.4 GB        |
| 100,000 (308,000)        | 7 s           | 13 s                         | 1.0 to 1.3 GB |
| 300,000 (923,000)        | 24 s          | 47 s                         | 1.6 to 1.7 GB |
| 370,000 (1,138,000)      |               | 67 s                         | 1.8 GB        |

The report counts the records first and refuses above about 700 per MB of heap (some 1.5 million here), rather than run out of
memory part way. `NODE_OPTIONS=--max-old-space-size=4096` raises both. It has not been measured on a network database, a
replica set or a managed service, where time will be longer.

### What it cannot see

- A gateway payment captured and never recorded here, or money that differs from the gateway's records.
- A top-up repeated by the driver or owner: two matching lines and balance changes look like two top-ups.
- Two faults that cancel out where only the balance is compared: top-ups and records from before lines had references.
- Settled wallet markers are dropped after 30 days; after that only the history, balance and session records are compared.
- Commission that was never recorded is only inferred from the plan's dates, and reported as ambiguous.
- The right price of a session: it compares the records with the amount the session holds, not with the tariff and the energy.
- The booking fee is taken to be ₹30, as it has always been.
- Gateway payments older than revenue lines, and sessions from before earnings were recorded, are only ambiguous.
- Plans or balances set directly in the database (test or seed data) are reported as faults.
