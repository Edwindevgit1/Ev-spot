/*
 * Phase 6b guards: a second kind of action adds params and results, never a second state machine, and nothing writes an
 * action's state except the repository's conditional transitions. The booking guard (architecture.unit.test.ts) is separate.
 */
import { readdirSync, readFileSync, statSync } from "node:fs";
import { join, relative } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";

const SRC = fileURLToPath(new URL("../../", import.meta.url));
const files = (dir: string): string[] =>
  readdirSync(dir).flatMap((name) => {
    const p = join(dir, name);
    return statSync(p).isDirectory() ? files(p) : p.endsWith(".ts") && !p.endsWith(".test.ts") && !p.includes("/test/") ? [p] : [];
  });
const rel = (p: string) => relative(SRC, p).split("\\").join("/");
const read = (r: string) => readFileSync(join(SRC, r), "utf8");
/** Source with its comments removed, so a guard matches code and not prose. */
const code = (text: string) =>
  text
    .replace(/\/\*[\s\S]*?\*\//g, "")
    .split("\n")
    .map((l) => l.replace(/(^|\s)\/\/.*$/, "$1"))
    .join("\n");
const naming = (pattern: RegExp) =>
  files(SRC)
    .filter((f) => pattern.test(code(readFileSync(f, "utf8"))))
    .map(rel)
    .sort();

const REPO = "modules/action/repositories/pendingAction.repository.ts";
const MODEL = "modules/action/models/pendingAction.model.ts";
const STATE = "modules/action/rules/actionState.ts";

describe("one state machine for every kind", () => {
  it("the states, the transition table and the live and blocking sets are defined in one file only", () => {
    expect(naming(/\b(ACTION_STATUSES|LIVE_STATUSES|BLOCKING_STATUSES)\s*(:[^=]+)?=/)).toEqual([STATE]);
    expect(naming(/\bconst EDGES\b/)).toEqual([STATE]);
    expect(naming(/\bcanTransition\s*=|function canTransition\b|function assertTransition\b/)).toEqual([STATE]);
  });

  it("the kinds are listed in one file, and the model takes both its kinds and its states from there", () => {
    expect(naming(/\bACTION_KINDS\s*=/)).toEqual([STATE]);
    const model = code(read(MODEL));
    expect(model).toMatch(/kind:\s*\{[^}]*enum:\s*ACTION_KINDS/);
    expect(model).toMatch(/status:\s*\{[^}]*enum:\s*ACTION_STATUSES/);
  });

  it("what is specific to a kind (params, hashing, results) has no states in it: the rules files never name one", () => {
    const status = /["'](proposed|approving|succeeded|rejected|expired|superseded|stale|failed_before_create|outcome_unknown|cancelled)["']/;
    for (const f of ["modules/action/rules/walkInParams.ts", "modules/action/rules/actionKinds.ts", "modules/action/rules/bookingParams.ts"]) {
      expect(status.test(code(read(f))), `${f} names a state`).toBe(false);
      expect(/\b(EDGES|transition|assertTransition|canTransition)\b/.test(code(read(f))), `${f} deals in transitions`).toBe(false);
    }
  });

  it("a walk-in's params have nothing a booking has: no slot, charger, battery levels, fee or tariff", () => {
    expect(/\b(chargerIndex|slotDate|startsAt|socCurrent|socTarget|bookingFee|tariff|driverId|userId)\b/i.test(code(read("modules/action/rules/walkInParams.ts")))).toBe(false);
  });

  it("the one-live-action index is on the conversation and the live flag only, so it holds across kinds", () => {
    expect(code(read(MODEL))).toMatch(/pendingActionSchema\.index\(\s*\{\s*conversationId:\s*1\s*\}\s*,\s*\{\s*unique:\s*true,\s*partialFilterExpression:\s*\{\s*live:\s*true\s*\}\s*\}\s*\)/);
  });
});

describe("nothing writes an action's state except the repository's conditional transitions", () => {
  const WRITES =
    /\bPendingAction\.(create|insertMany|insertOne|updateOne|updateMany|findOneAndUpdate|findByIdAndUpdate|replaceOne|findOneAndReplace|bulkWrite|deleteOne|deleteMany|findOneAndDelete|findByIdAndDelete)\(|\.collection\.(insert|update|replace|delete|bulkWrite)/;

  it("only the repository calls a write on the collection (the model file and the tests excepted)", () => {
    expect(naming(WRITES)).toEqual([REPO]);
  });

  it("in the repository, the status is written in one place (update, behind legalSources), and there is exactly one conditional single-update and no unconditional one", () => {
    const repo = code(read(REPO));
    // Two conditional single-updates: the state move (update), and the station's decision recorded on a succeeded booking's result
    // (recordOwnerDecision). The second never sets the status; that is asserted below.
    expect((repo.match(/findOneAndUpdate\(/g) ?? []).length).toBe(2);
    // What it writes (the `set` values) is result fields only; its filter may read the status, and it never sets one.
    const decision = repo.slice(repo.indexOf("async recordOwnerDecision("), repo.indexOf("async recordOwnerDecision(") + 1200);
    const setBlock = decision.slice(decision.indexOf("const set"), decision.indexOf("return await PendingAction.findOneAndUpdate"));
    expect(setBlock).not.toMatch(/\bstatus\b/);
    expect(setBlock).toMatch(/"result\.ownerDecision"/);
    expect(decision).toMatch(/"result\.ownerDecision":\s*\{\s*\$exists:\s*false\s*\}/);
    expect((repo.match(/\.updateOne\(|findByIdAndUpdate\(|replaceOne\(|\.save\(/g) ?? []).length).toBe(0);
    // The state is set in `update` (the history entry beside it records it; it does not set it).
    expect((repo.match(/\$set\s*=\s*\{[^;]*\bstatus:\s*to\b/g) ?? []).length).toBe(1);
    expect((repo.match(/\$set:\s*\{[^}]*\bstatus\b/g) ?? []).length).toBe(0);
    // Every move, single or many, takes its allowed sources from the machine.
    expect(repo).toMatch(/status:\s*\{\s*\$in:\s*legalSources\(from,\s*to\)\s*\}[\s\S]*update\(to,\s*extra,\s*now,\s*requestId\)/);
    expect(repo).toMatch(/function legalSources[\s\S]*assertTransition\(f,\s*to\)/);
    // updateMany is used by the two movers and by retention only.
    expect((repo.match(/updateMany\(/g) ?? []).length).toBe(2);
    expect(repo).toMatch(/async moveMany[\s\S]*?updateMany\(/);
    expect(repo).toMatch(/async extendRetention[\s\S]*?updateMany\([\s\S]*?\$set:\s*\{\s*retainUntil\s*\}/);
  });

  it("no other action code sets a state by itself: only repository methods change one", () => {
    const actionCode = files(join(SRC, "modules/action")).map(rel);
    expect(actionCode.length).toBeGreaterThan(10);
    for (const f of actionCode.filter((r) => r !== REPO && r !== MODEL && r !== STATE)) {
      expect(/\$set:\s*\{[^}]*\bstatus\b/.test(code(read(f))), `${f} sets a status`).toBe(false);
    }
  });
});

describe("the walk-in kind is used by its proposal and its approval, never by the booking services (through Phase 6d)", () => {
  it("the kind's name appears in the rules, the model, the repository, and the walk-in proposal, approval and DTOs only: no booking service or tool uses it", () => {
    expect(naming(/["']walk_in["']/)).toEqual(
      [
        REPO,
        MODEL,
        "modules/action/rules/actionKinds.ts",
        STATE,
        "modules/action/services/walkInProposal.service.ts",
        "modules/action/services/walkInApproval.service.ts",
        "modules/action/dtos/walkInAction.dto.ts",
        "modules/action/dtos/anyAction.dto.ts",
        // Phase 6e: the assistant's kind-aware fixed wording, the conversation service that reads the latest action's kind for it,
        // and the evaluation cases. Not a tool: see the next test.
        "modules/agent/orchestration/actionWording.ts",
        "modules/agent/evaluation/cases.ts",
        "modules/conversation/services/conversation.service.ts",
      ].sort(),
    );
    for (const f of ["modules/action/services/approval.service.ts", "modules/action/services/reconcile.service.ts"]) expect(/walk[-_ ]?in/i.test(code(read(f))), `${f} deals in walk-ins`).toBe(false);
    // No model-facing tool knows of a walk-in or of any action: the model cannot prepare, approve or reject one.
    for (const f of files(join(SRC, "modules/agent/tools")).map(rel)) expect(/walk[-_ ]?in|pending_?action|PendingAction/i.test(code(read(f))), `${f} deals in walk-ins or actions`).toBe(false);
  });

  it("the walk-in routes are the proposal, and the approve and reject under their own path: the booking routes stay under /actions", () => {
    const route = code(read("modules/action/routes/action.route.ts"));
    expect(route.match(/router\.post\("[^"]*walk-in[^"]*"/g)).toEqual([
      'router.post("/:id/walk-in-proposals"',
      'router.post("/:id/walk-in-actions/:actionId/approve"',
      'router.post("/:id/walk-in-actions/:actionId/reject"',
    ]);
    expect(route).toMatch(/router\.post\("\/:id\/actions\/:actionId\/approve",[^;]*c\.approve\)/);
    expect(route).toMatch(/router\.post\("\/:id\/actions\/:actionId\/reject",[^;]*c\.reject\)/);
    expect(route).toMatch(/\/walk-in-actions\/:actionId\/approve",[^;]*c\.approveWalkIn\)/);
    expect(route).toMatch(/\/walk-in-actions\/:actionId\/reject",[^;]*c\.rejectWalkIn\)/);
  });

  it("the walk-in approval never names a booking write or a booking read, and its repository calls name the walk-in kind", () => {
    const a = code(read("modules/action/services/walkInApproval.service.ts"));
    expect(/createBooking|listBookings|closeBookingRequest|bookingQuote|walletBalance|bookingSlots/.test(a)).toBe(false);
    expect(a).toMatch(/ACTION_CLAIM_LEASE_MS,\s*"walk_in"\)/);
    expect(a).toMatch(/\.reject\(driver\.userId,\s*conversationId,\s*actionId,\s*now,\s*"walk_in"\)/);
    expect(a).toMatch(/a\.kind\s*!==\s*"walk_in"|live\.kind\s*!==\s*"walk_in"/);
  });

  it("the walk-in write has one call, sending the stored station and car and the durable key, and the key is derived from immutable fields only", () => {
    const a = code(read("modules/action/services/walkInApproval.service.ts"));
    expect(a.match(/\.createWalkIn\(/g)?.length).toBe(2); // the approval, and the same-key retry in reconciliation
    expect(a.match(/\.createWalkIn\(driver\.credentials,\s*\{\s*stationId:\s*a\.params\.stationId,\s*carId:\s*a\.params\.carId,\s*clientRequestId:\s*(key|walkInRequestKey\(a\))\s*\}/g)?.length).toBe(
      2,
    );
    const key = code(read("modules/action/rules/walkInRequestKey.ts"));
    expect(key).toMatch(/update\(`walk-in:\$\{String\(a\.driverId\)\}:\$\{String\(a\._id\)\}`\)/);
    expect(/Math\.random|randomUUID|randomBytes|Date\.now|new Date/.test(key)).toBe(false);
  });

  it("the walk-in proposal makes no EV Spot write: its service and check never name the walk-in write", () => {
    for (const f of ["modules/action/services/walkInProposal.service.ts", "modules/action/services/walkInCheck.ts", "modules/action/services/proposalFlow.ts"])
      expect(/createWalkIn|createBooking/.test(code(read(f))), f).toBe(false);
  });

  it("a booking service never gets a walk-in action: each of its repository calls that picks an action names kind booking", () => {
    const approval = code(read("modules/action/services/approval.service.ts"));
    expect(approval).toMatch(/ACTION_CLAIM_LEASE_MS,\s*"booking"\)/);
    expect(approval).toMatch(/\.reject\(driver\.userId,\s*conversationId,\s*actionId,\s*now,\s*"booking"\)/);
    expect(approval).toMatch(/live\.kind\s*!==\s*"booking"/);
  });
});
