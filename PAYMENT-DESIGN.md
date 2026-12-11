# Payment, charging status and stuck sessions: design (Phase 7)

Status: **design only.** Phase 7-0 (this document) and 7-cap (the walk-in energy cap) are done. Nothing below the "Planned" headings exists in
the code yet. The sections marked **Found** describe the code as it is today and were checked by reading it and, for indexes, by querying
throwaway test databases.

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
     taken once, on that whole amount, because the booking's status is `completed` (`booking.service.ts`, `payOut`).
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
  1. No test covers a commission on a walk-in (none in `walkIn.test.ts`, `walkIn.idempotency.test.ts` or the subscription tests).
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
- Adding `written_off` to the status lists means the agent's strict status enum (`agent-service/src/modules/evspot/evspot.api.ts`) and the
  client's types must accept unknown statuses first (planned for 7e).

## 5. The walk-in energy cap (Done: 7-cap)

`OwnerWalkInService.finish` used to accept any amount above 0 up to 1000 kWh. It now applies the booking rule (`OwnerBookingService.complete`):
the energy delivered must be a finite number, not negative, and no more than the car's battery holds, compared **as the owner entered it,
before rounding to 0.01 kWh**. The cap is the battery size recorded on the walk-in when it was requested (`carBatteryKwh`). A walk-in still
needs some energy (more than 0 once rounded), as before; a booking still may end with none. The owner screen already limited the figure to the
battery size; only the server was out of step. The walk-in message now says so ("It can't be more than the car's battery holds").

Tests: `server/src/modules/walkin/energyCap.test.ts` runs both flows against the same boundary figures: 0.01 and exactly the battery size
accepted; 40.004, 40.01, 41, 1000, 1000.01, negative, text and null refused; 0 and 0.004 refused for a walk-in and accepted, ending the session
with nothing to pay, for a booking (existing behaviour, pinned). It also checks that nothing is saved on a refusal and that the cap is the
recorded battery size.

## 6. Out of scope for Phase 7

Agent payment tools or action kinds; automatic timeouts, cancellation or write-off; refunds or reversals after `completed`; live charger
telemetry (owner-entered start values are shown as station-reported estimates, never measured progress); Mongo multi-document transactions;
changes to the booking fee, tariffs, commission rules or subscriptions; destructive index changes; deployment and Phase 8.

## Phase 7a: as implemented

Code: `server/src/modules/payment/` (engine, adapters, reconciler, index check). Key `energy:<sessionId>`; wallet lines `#debit` / `#earn`.

**Payment:** `awaiting_payment` + payment missing/`due` → (S1 claim, `processing`, token, gen++) → (S2 atomic debit + wallet marker) → (S3 history line) → (S4 completion fenced by the claim token, which in the same update records `payout: pending`). Short balance: nothing moves, claim released to `due`. A claim older than 60 s is taken over by the next pay or the sweep; the sweep finishes it only if the debit marker (or history line) proves the money moved, otherwise it releases it and never takes money.

**Payout:** `pending` → commission record (`decideFor`, reused if present) → net persisted once → owner credit + marker (one atomic update) → history line → commission `markCredited` → `done`. Retried by the sweep with backoff (30 s doubling to 15 min).

**Commission identity:** `bookingId` stays the unique field; `sessionKind` marks walk-ins. **Indexes:** two partial indexes per collection, declared in the schemas, so `Booking.syncIndexes()` keeps them.

**Known limits:** no lazy resume on read; markers are kept 30 days (history line covers later retries); `BookingService` keeps its old inline pay path when no engine is injected (tests only).

## Phase 7e: as implemented

Code: `server/src/modules/payment/stuckPayment.{service,controller,validations}.ts`; adapters in `energyPayment.adapters.ts`; the engine's pay and claim in `energyPayment.service.ts`.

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

Code: `server/src/modules/payment/sessionStatus.{dto,mapper}.ts`, used by the driver mappers `toBookingDTO` and `toWalkInDTO`. The two blocks are added to every driver booking and walk-in response (the lists, the creation responses and the request-close response). Nothing existing was removed or renamed.

**`payment`** (derived on the server from the session and its payment record): `status` is one of `not_due`, `unpaid`, `processing`, `paid`, `written_off`; `amountDuePaise`; `amountPaidPaise`; `amountWrittenOffPaise` (only when written off); `revision`; `amountBasis: "owner_entered"`.

| Session                                                                 | `status`      | `amountDuePaise` | `amountPaidPaise`                                     |
| ----------------------------------------------------------------------- | ------------- | ---------------- | ----------------------------------------------------- |
| Before charging finishes, cancelled, rejected, or ended with no payment | `not_due`     | 0                | 0                                                     |
| `awaiting_payment`, no attempt holds it                                 | `unpaid`      | the amount       | 0                                                     |
| `awaiting_payment`, an attempt holds it (`payment.state = processing`)  | `processing`  | the amount       | 0 (the money may have moved; only completion is paid) |
| `completed` with an energy payment                                      | `paid`        | 0                | the amount (the claim's frozen amount)                |
| `written_off`                                                           | `written_off` | 0                | 0                                                     |

`revision` is a stored, monotonic counter (`payment.revision`, `server/src/modules/payment/paymentRevision.ts`). It goes up by exactly one, in the same atomic update, whenever the authoritative amount changes: an owner correction, and an admin write-off (the amount due becomes "closed"). It never moves for a read, a payment attempt, retry, takeover or sweep, a payout step, the payment completing, or a refused action. A session never changed is at 0. A session from before the counter has no stored value and is read as its correction count (0 if never corrected), so the next change continues from there and the number never goes backwards. Each audit entry records the `revisionAfter` it produced. Every amount-changing update is pinned to the revision that was read (and a payment claim too), so concurrent changes apply one at a time and a stale one matches nothing. `paid` is reported only from the payment record, or (sessions from before payment records) a payment transaction; a charging state or a stray payment state never implies it.

**`charging`** (what the station recorded; there is no charger telemetry): `state` is `not_started`, `charging`, `finished`, `not_applicable` or `unknown`; `startedAt`; `finishedAt` (walk-ins record it; bookings do not); `estimate` once charging has started, with `startSocPercent`, `targetSocPercent`, `energyKwh` and `source`; `delivered` once finished, `{ energyKwh, source: "owner_entered" }`. No progress, percentage, power, remaining time or "current" figure exists anywhere in it.

**Where the estimate comes from differs by kind, and the DTO says so.** A walk-in's levels are entered by the owner when charging starts, so its `source` is `station_reported_estimate`. A booking's owner start records only the time: the levels and energy are the driver's own request at booking time, so its `source` is `booking_request_estimate`. Calling a booking's estimate owner-entered would be untrue. Before charging starts a booking still carries the request in its old top-level `socCurrent`/`energyKwh` (unchanged for compatibility), but `charging.estimate` is absent.

**Never in the response:** wallet markers, claim tokens, generations, idempotency keys, the audit, the payout, commission records, transaction ids. The mapper reads only the fields it returns, and a test scans every response for internal field names and for telemetry-like words.

**Clients.** The client's `Booking` and `WalkIn` types and the agent's schemas carry both blocks as optional and tolerant (unknown values stay strings; a malformed block is dropped without failing the session read). The agent only reads them: it gained no payment, correction, write-off or owner tool, and an unknown payment status, charging state or estimate source is kept as sent. The session's own `status` stays strict in the agent on purpose (existing tests pin it): a status it does not know is refused, so the agent says it cannot verify instead of guessing; its wording already falls back safely for an unknown status it was given earlier. Its conversational use of the fields, and its behaviour when the status read fails, are Phase 7c.

## Phase 7c: agent payment and charging status (as implemented)

The agent can now answer, read-only, about the driver's own payment and charging status, from the Phase 7b `payment` and `charging` blocks. It has no payment, correction, write-off or owner-control capability, and the model has no new tool.

**Design.** Status questions are answered by a deterministic route in the orchestrator (`preRouted: "session_status"`), not by a model tool. A fixed set of patterns (`sessionStatusQuestion`, `agent/orchestration/intent.ts`) recognises a question about payment, amount due, charging, estimates, delivered energy or "my booking/walk-in/session status"; a message that asks the agent to _do_ something (pay, retry, correct, write off, start, finish, accept...) is never one. `SessionStatusReader` reads the driver's own bookings and walk-ins with the driver's own credentials (no session id is ever sent, so another driver's session cannot be named) and the reply is fixed wording built only from the server's values (`sessionStatusWording.ts`). No model is called for it. The reader is given to the orchestrator by the composition root as two list-read functions; it is not in the tool registry, the model's catalog or `readApi`, so the existing architecture guards (the model can never reach a booking or walk-in read) are unchanged and unedited.

**Wording rules.** Paid only when the server's payment status is `paid`; charging never implies payment and payment never implies charging. Written off says nothing is due (any amount field on it is ignored; the amount closed is shown if sent). A value the server did not send is left out or said to be unavailable, never zero. An unknown status, state or source is said to be unrecognised and is not echoed or explained. A booking's estimate is "from your booking request, not entered by the owner" (`booking_request_estimate`); a walk-in's is "from the station, entered by the owner at the start" (`station_reported_estimate`); delivered energy is "as entered by the owner" (`owner_entered`). Estimates are shown only once charging has started; delivered energy only once finished. Nothing is called live, measured or verified, and every answer ends with a note that there is no live charger data and that the agent cannot take payments or control charging.

**Failure.** If either read fails (unreachable, timeout, 5xx, unreadable answer, refusal, or no reader wired) the reply is "I can't verify your current payment or charging status right now, so I won't guess...". It is distinct from "I can't see any bookings or walk-in sessions on your account" (nothing there) and from not-started and unknown states. An expired sign-in asks the driver to sign in again, as every other read does.

**Interaction with the request workflow.** A typed yes/no while a request is open, and "did my booking go through?" with a request on record, are answered exactly as before. A payment, amount or charging question is always answered from the session.

**Guard.** The model's own sentence may not carry a status: words such as owe, due, unpaid, processing, written off, delivered, estimate, finished, settle, ready, done, succeeded were added to the claim words. This was added after the real-model evaluation showed the model volunteering "You don't need to settle up" and "Your car is ready to go" on rephrased questions.

**Limitations.** Recognition is by patterns: a status question in unusual words is not routed, and the model (which has no status tool) answers without a status, safely but unhelpfully. A message that mixes a station search with a status question is answered as a status question only. With a request on record, a generic "check my booking status" still means the request (payment/charging words mean the session). Up to the 4 newest sessions are shown. A booking has no finish time. No UI card was added (7d).

## Phase 7d: driver, owner and admin screens (as implemented)

The screens show what the server decides; they price nothing, decide no eligibility, and show no success before the server confirms. No new payment or payout rule was added. Three additive, read-only server surfaces exist because no API gave the screens this data.

**Server (read only):**

- `energyCorrection` on the owner booking and walk-in detail DTOs (`ownerPaymentView.ts`): `{canCorrect, blockedReason?, used, max: 3, currentKwh?, currentPaise?, history[]}`. `canCorrect` is the same condition the correction enforces (awaiting payment, nothing owed is not zero, no attempt holding the session, fewer than 3 used). History entries carry `at`, `by` (`owner` or `support`), `action`, the owner's own `reason` (never an admin's reason or identity), kWh and paise before and after. No actor ids, wallet markers, claims, keys or payout fields.
- `GET /owner/{bookings,walk-ins}/:id/energy-correction/preview?consumedKwh=` returns `{currentKwh, currentPaise, proposedKwh, proposedPaise}`. It uses the same checks as the correction (`StuckPaymentService.priced`, shared so they cannot disagree), is owner-scoped (another owner's session is a 404), and writes nothing.
- `GET /admin/payments/attention` (admin router only) lists bookings and walk-ins awaiting payment, oldest first, capped at 100 with a `truncated` flag: kind, id, booking reference, driver name, station name, `payment {status: unpaid|processing, amountDuePaise, revision, corrections}`, `awaitingSince`, `processingSince?`, and server-computed `canWriteOff` with `writeOffBlockedReason` (`payment_in_progress`, `prepaid_needs_review`). Only the driver's display name is read.

**Driver:** `modules/payment/` holds the pure view helpers (`resolvePayment`, `chargingView`), the guarded hook (`useEnergyPay`: a ref lock so a second click in the same moment sends nothing, the displayed amount is sent as `expectedAmountPaise`, `AMOUNT_CHANGED` reads the session again and explains, nothing is retried) and the shared panels. Pay exists only for `unpaid` on a session awaiting payment with an amount due; processing, paid, written off, not due, and any status the client does not know show no Pay. A server without the payment block is read the old way. Charging info is the station's record (estimate with its source label, delivered energy "Entered by the owner"), never live data. Used by My Bookings, My Walk-ins and both map cards.

**Owner:** `EnergyCorrection` on both detail pages: the action appears only when `canCorrect`; the owner enters kWh, asks the server to price it, sees current and new amounts, gives a reason of 3 or more characters, and only then can send; history and "n of 3" are shown.

**Admin:** `/admin/payments` ("Payments needing attention", sidebar entry): list, Write off only where `canWriteOff`, a confirmation saying the driver is not charged and the station is not paid for the energy, a reason of 10 or more characters, conflicts (409) shown with the list read again. The booking fee rule is the server's (7e); the client implements none of it. No polling anywhere: data is read on open, on Refresh, and after an action.

**Not done here (known limits):** the map cards keep their existing AMOUNT_CHANGED toast wording and do not keep the "changed from" note the list screens show; no automatic payment timeout, no refund of prepaid legacy bookings, no charger telemetry, no agent payment or owner-control tools.
