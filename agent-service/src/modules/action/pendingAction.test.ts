/*
 * The pending-action core (Phase 5b) against a throwaway MongoDB: indexes, driver isolation, the atomic approval claim under
 * concurrency, expiry, lost claims, claim fencing, reconciliation, rejection, supersede and cancellation, and that no state
 * change outside the state machine is possible through the repository.
 */
import mongoose, { Types } from "mongoose";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { AgentDatabase } from "../../shared/config/db.js";
import { ensureAgentIndexes } from "../conversation/models/index.js";
import { ACTION_CLAIM_LEASE_MS, actionExpiry } from "./action.constants.js";
import { type IPendingAction, MAX_ACTION_HISTORY, PendingAction } from "./models/pendingAction.model.js";
import { PendingActionRepository } from "./repositories/pendingAction.repository.js";
import { ACTION_STATUSES, type ActionStatus, isTerminal } from "./rules/actionState.js";
import { parseBookingParams } from "./rules/bookingParams.js";

// Its own database: test files run in parallel, and another file drops evspot_agent_test.
const database = new AgentDatabase(process.env.MONGODB_URI!.replace(/\/[^/?]+(\?|$)/, "/evspot_agent_actions_test$1"));
const repo = new PendingActionRepository();
const A = new Types.ObjectId().toString();
const B = new Types.ObjectId().toString();
const conv = () => new Types.ObjectId().toString();
const idOf = (a: { _id: unknown }) => String(a._id);
const { params, paramsHash: HASH } = parseBookingParams({
  stationId: "665f1c2a9b1e4a0012345678",
  carId: "664a0b1c2d3e4f5a6b7c8d9e",
  chargerIndex: 1,
  startsAt: "2026-12-11T04:30:00.000Z",
  slotDate: "2026-12-11",
  socCurrent: 20,
  socTarget: 80,
});
const later = (ms: number) => new Date(Date.now() + ms);

async function propose(driver = A, conversationId = conv(), expiresAt = actionExpiry(new Date(), 300)) {
  const r = await repo.create(driver, conversationId, { params, paramsHash: HASH, expiresAt, retainUntil: later(30 * 86_400_000), requestId: "req-propose" });
  if (r.kind !== "created") throw new Error("expected a new proposal");
  return { action: r.action, id: idOf(r.action), conversationId };
}
const reload = async (id: string) => (await PendingAction.findById(id).lean())!;
const claimNow = (id: string, c: string, requestId: string, driver = A, hash = HASH, now = new Date()) => repo.claim(driver, c, id, hash, requestId, now, ACTION_CLAIM_LEASE_MS);

/** Puts an action straight into a terminal state, for the "nothing leaves a terminal state" checks. */
async function inState(status: ActionStatus) {
  const p = await propose();
  await PendingAction.updateOne({ _id: p.id }, { $set: { status }, $unset: { live: 1 } });
  return p;
}

beforeAll(async () => {
  await database.connect();
  await mongoose.connection.dropDatabase();
  await ensureAgentIndexes();
});
afterAll(async () => {
  await mongoose.connection.dropDatabase();
  await database.disconnect();
});
beforeEach(async () => {
  await PendingAction.deleteMany({});
});

describe("indexes", () => {
  it("one live action per conversation, a read index, and a TTL on retention only (never on the approval deadline)", async () => {
    const idx = await PendingAction.collection.indexes();
    expect(idx.find((i) => i.key.conversationId === 1 && Object.keys(i.key).length === 1)).toMatchObject({ unique: true, partialFilterExpression: { live: true } });
    expect(idx.some((i) => i.key.driverId === 1 && i.key.conversationId === 1 && i.key.createdAt === -1)).toBe(true);
    expect(idx.find((i) => i.key.retainUntil === 1)?.expireAfterSeconds).toBe(0);
    expect(idx.some((i) => i.key.expiresAt !== undefined)).toBe(false);
  });
});

describe("creating proposals", () => {
  it("creates a live proposal with its immutable params, hash, deadline and first history entry", async () => {
    const { action } = await propose();
    expect(action).toMatchObject({ status: "proposed", live: true, kind: "booking", paramsHash: HASH });
    expect(action.params).toMatchObject(params);
    expect(action.history.map((h) => h.status)).toEqual(["proposed"]);
  });

  it("refuses a second live action in the same conversation, also when many arrive together", async () => {
    const c = conv();
    const results = await Promise.all(Array.from({ length: 10 }, () => repo.create(A, c, { params, paramsHash: HASH, expiresAt: later(300_000), retainUntil: later(86_400_000) })));
    expect(results.filter((r) => r.kind === "created")).toHaveLength(1);
    expect(results.filter((r) => r.kind === "live_exists")).toHaveLength(9);
    expect(await PendingAction.countDocuments({ conversationId: c })).toBe(1);
  });

  it("a superseded proposal frees the conversation for the next; one being approved is never superseded", async () => {
    const p = await propose();
    expect(await repo.supersedeProposed(A, p.conversationId)).toBe(1);
    expect(await reload(p.id)).toMatchObject({ status: "superseded" });
    expect((await reload(p.id)).live).toBeUndefined();
    const next = await repo.create(A, p.conversationId, { params, paramsHash: HASH, expiresAt: later(300_000), retainUntil: later(86_400_000) });
    expect(next.kind).toBe("created");

    const n = next as Extract<typeof next, { kind: "created" }>;
    await claimNow(idOf(n.action), p.conversationId, "r1");
    expect(await repo.supersedeProposed(A, p.conversationId)).toBe(0);
    expect(await reload(idOf(n.action))).toMatchObject({ status: "approving" });
  });
});

describe("driver isolation", () => {
  it("another driver's action is absent to every method, and nothing of it changes", async () => {
    const p = await propose(A);
    expect(await repo.findOwned(B, p.id)).toBeNull();
    expect(await repo.findLive(B, p.conversationId)).toBeNull();
    expect(await repo.listForConversation(B, p.conversationId, 10)).toEqual([]);
    expect(await claimNow(p.id, p.conversationId, "r", B)).toEqual({ kind: "not_claimable", action: null });
    expect(await repo.reject(B, p.conversationId, p.id)).toBeNull();
    expect(await repo.supersedeProposed(B, p.conversationId)).toBe(0);
    expect(await repo.expireDue(B, p.conversationId, later(3_600_000))).toBe(0);
    expect(await repo.cancelForConversation(B, p.conversationId)).toEqual({ cancelled: 0, blocked: false });
    await claimNow(p.id, p.conversationId, "holder");
    expect(await repo.finish(B, p.id, "holder", "succeeded", { result: { bookingId: "x" } })).toBeNull();
    expect(await repo.releaseClaim(B, p.id, "holder")).toBeNull();
    expect(await repo.recoverLostClaims(B, p.conversationId, later(3_600_000))).toBe(0);
    expect(await reload(p.id)).toMatchObject({ status: "approving", claim: { requestId: "holder" } });
  });

  it("a malformed id is simply not found", async () => {
    expect(await repo.findOwned(A, "not-an-id")).toBeNull();
    expect(await claimNow("not-an-id", conv(), "r")).toEqual({ kind: "not_claimable", action: null });
  });
});

describe("the approval claim", () => {
  it("20 parallel approvals: exactly one claims it, the other 19 see it already approving", async () => {
    const p = await propose();
    const results = await Promise.all(Array.from({ length: 20 }, (_, i) => claimNow(p.id, p.conversationId, `req-${i}`)));
    const winners = results.filter((r) => r.kind === "claimed");
    expect(winners).toHaveLength(1);
    const losers = results.filter((r) => r.kind === "not_claimable");
    expect(losers).toHaveLength(19);
    for (const l of losers) expect(l.action?.status).toBe("approving");
    const row = await reload(p.id);
    expect(row.claim?.requestId).toBe((winners[0] as { action: IPendingAction }).action.claim?.requestId);
    expect(row.history.filter((h) => h.status === "approving")).toHaveLength(1);
  });

  it("only with the exact params hash the driver was shown", async () => {
    const p = await propose();
    const other = parseBookingParams({ ...params, socTarget: 90 }).paramsHash;
    expect((await claimNow(p.id, p.conversationId, "r", A, other)).kind).toBe("not_claimable");
    expect((await claimNow(p.id, p.conversationId, "r", A, "")).kind).toBe("not_claimable");
    expect(await reload(p.id)).toMatchObject({ status: "proposed" });
    expect((await claimNow(p.id, p.conversationId, "r", A, HASH)).kind).toBe("claimed");
  });

  it("only in its own conversation", async () => {
    const p = await propose();
    expect((await claimNow(p.id, conv(), "r")).kind).toBe("not_claimable");
    expect(await reload(p.id)).toMatchObject({ status: "proposed" });
  });

  it("never once its deadline has passed, even before expiry has been recorded", async () => {
    const p = await propose(A, conv(), later(-1));
    const r = await claimNow(p.id, p.conversationId, "r");
    expect(r.kind).toBe("not_claimable");
    expect(await reload(p.id)).toMatchObject({ status: "proposed" });
    // The deadline is exact: one millisecond before it, the claim works.
    const q = await propose(A, conv(), new Date(Date.now() + 60_000));
    expect((await claimNow(q.id, q.conversationId, "r", A, HASH, new Date(q.action.expiresAt.getTime() - 1))).kind).toBe("claimed");
  });
});

describe("expiry", () => {
  it("lazily expires due proposals of the conversation only, and an expired one can no longer be claimed or rejected", async () => {
    const due = await propose(A, conv(), later(-1000));
    const fresh = await propose(A, conv(), later(300_000));
    expect(await repo.expireDue(A, due.conversationId)).toBe(1);
    expect(await repo.expireDue(A, fresh.conversationId)).toBe(0);
    expect(await reload(due.id)).toMatchObject({ status: "expired" });
    expect((await reload(due.id)).live).toBeUndefined();
    expect((await claimNow(due.id, due.conversationId, "r")).kind).toBe("not_claimable");
    expect(await repo.reject(A, due.conversationId, due.id)).toBeNull();
    expect(await reload(due.id)).toMatchObject({ status: "expired" });
  });

  it("never expires an action that is being approved or whose outcome is unknown", async () => {
    const p = await propose(A, conv(), later(5_000));
    await claimNow(p.id, p.conversationId, "r");
    expect(await repo.expireDue(A, p.conversationId, later(60_000))).toBe(0);
    expect(await reload(p.id)).toMatchObject({ status: "approving" });
  });

  it("an expired proposal frees the conversation for a new one", async () => {
    const p = await propose(A, conv(), later(-1));
    await repo.expireDue(A, p.conversationId);
    expect((await repo.create(A, p.conversationId, { params, paramsHash: HASH, expiresAt: later(300_000), retainUntil: later(86_400_000) })).kind).toBe("created");
  });
});

describe("finishing an approval", () => {
  it.each(["succeeded", "stale", "failed_before_create", "outcome_unknown"] as const)("the claim holder can move it to %s, once", async (to) => {
    const p = await propose();
    await claimNow(p.id, p.conversationId, "holder");
    const outcome = to === "succeeded" ? { result: { bookingId: "6661aa", bookingStatus: "pending" } } : { failure: { stage: "before_create" as const, code: "SLOT_TAKEN" } };
    const done = await repo.finish(A, p.id, "holder", to, outcome);
    expect(done).toMatchObject({ status: to });
    expect(await repo.finish(A, p.id, "holder", to, outcome)).toBeNull(); // not twice
    expect(done!.live).toBe(to === "outcome_unknown" ? true : undefined);
  });

  it("nobody but the holder can finish it", async () => {
    const p = await propose();
    await claimNow(p.id, p.conversationId, "holder");
    expect(await repo.finish(A, p.id, "someone-else", "succeeded", { result: { bookingId: "x" } })).toBeNull();
    expect(await reload(p.id)).toMatchObject({ status: "approving" });
  });

  it("an approval that was never claimed cannot be finished", async () => {
    const p = await propose();
    expect(await repo.finish(A, p.id, "anyone", "succeeded", { result: { bookingId: "x" } })).toBeNull();
    expect(await reload(p.id)).toMatchObject({ status: "proposed" });
  });

  it("a 401 gives the claim back: proposed again, claimable again, and only by the holder", async () => {
    const p = await propose();
    await claimNow(p.id, p.conversationId, "holder");
    expect(await repo.releaseClaim(A, p.id, "other")).toBeNull();
    const back = await repo.releaseClaim(A, p.id, "holder");
    expect(back).toMatchObject({ status: "proposed", live: true });
    expect(back!.claim).toBeUndefined();
    expect(await repo.finish(A, p.id, "holder", "succeeded", { result: { bookingId: "x" } })).toBeNull(); // the old holder is done
    expect((await claimNow(p.id, p.conversationId, "second")).kind).toBe("claimed");
  });
});

describe("a lost claim (the approving request died or hung)", () => {
  it("is not touched while its lease runs, then becomes outcome_unknown; the late holder cannot overwrite that", async () => {
    const p = await propose();
    const claimedAt = new Date();
    await claimNow(p.id, p.conversationId, "holder", A, HASH, claimedAt);
    expect(await repo.recoverLostClaims(A, p.conversationId, new Date(claimedAt.getTime() + ACTION_CLAIM_LEASE_MS - 1))).toBe(0);
    expect(await repo.recoverLostClaims(A, p.conversationId, new Date(claimedAt.getTime() + ACTION_CLAIM_LEASE_MS))).toBe(1);
    expect(await reload(p.id)).toMatchObject({ status: "outcome_unknown", live: true });
    // The holder resumes and tries to record a result of its own: refused, the action stays unknown until reconciled.
    expect(await repo.finish(A, p.id, "holder", "failed_before_create", { failure: { stage: "before_create", code: "SLOT_TAKEN" } })).toBeNull();
    expect(await repo.releaseClaim(A, p.id, "holder")).toBeNull();
    expect(await reload(p.id)).toMatchObject({ status: "outcome_unknown" });
  });

  it("reconciliation resolves an unknown outcome exactly once, however many readers race", async () => {
    const p = await propose();
    await claimNow(p.id, p.conversationId, "holder");
    await repo.finish(A, p.id, "holder", "outcome_unknown", { failure: { stage: "after_unknown", code: "TIMEOUT" } });
    const results = await Promise.all(
      Array.from({ length: 10 }, (_, i) =>
        repo.resolveUnknown(A, p.id, i % 2 ? "succeeded" : "failed_before_create", i % 2 ? { result: { bookingId: `b-${i}` } } : { failure: { stage: "after_unknown", code: "NOT_FOUND" } }),
      ),
    );
    expect(results.filter(Boolean)).toHaveLength(1);
    const row = await reload(p.id);
    expect(["succeeded", "failed_before_create"]).toContain(row.status);
    expect(row.live).toBeUndefined();
    expect(row.history.filter((h) => h.status === row.status)).toHaveLength(1);
  });

  it("only an unknown outcome can be reconciled", async () => {
    const p = await propose();
    expect(await repo.resolveUnknown(A, p.id, "succeeded", { result: { bookingId: "x" } })).toBeNull();
    await claimNow(p.id, p.conversationId, "holder");
    expect(await repo.resolveUnknown(A, p.id, "succeeded", { result: { bookingId: "x" } })).toBeNull();
    expect(await reload(p.id)).toMatchObject({ status: "approving" });
  });
});

describe("rejection", () => {
  it("rejects a proposal, and repeating it returns the same rejected action", async () => {
    const p = await propose();
    const first = await repo.reject(A, p.conversationId, p.id);
    expect(first).toMatchObject({ status: "rejected" });
    const again = await repo.reject(A, p.conversationId, p.id);
    expect(again).toMatchObject({ status: "rejected" });
    expect((await reload(p.id)).history.filter((h) => h.status === "rejected")).toHaveLength(1);
  });

  it("cannot reject one being approved", async () => {
    const p = await propose();
    await claimNow(p.id, p.conversationId, "holder");
    expect(await repo.reject(A, p.conversationId, p.id)).toBeNull();
    expect(await reload(p.id)).toMatchObject({ status: "approving" });
  });

  it("reject and approve racing: exactly one of them wins", async () => {
    for (let round = 0; round < 10; round++) {
      const p = await propose();
      const [rej, ...claims] = await Promise.all([repo.reject(A, p.conversationId, p.id), ...Array.from({ length: 5 }, (_, i) => claimNow(p.id, p.conversationId, `r${i}`))]);
      const claimed = claims.filter((c) => c.kind === "claimed").length;
      const row = await reload(p.id);
      if (row.status === "rejected") {
        expect(claimed).toBe(0);
        expect(rej).not.toBeNull();
      } else {
        expect(row.status).toBe("approving");
        expect(claimed).toBe(1);
        expect(rej).toBeNull();
      }
    }
  });
});

describe("conversation deletion", () => {
  it("cancels a proposal and allows the deletion", async () => {
    const p = await propose();
    expect(await repo.cancelForConversation(A, p.conversationId)).toEqual({ cancelled: 1, blocked: false });
    expect(await reload(p.id)).toMatchObject({ status: "cancelled" });
    expect((await claimNow(p.id, p.conversationId, "late")).kind).toBe("not_claimable");
  });

  it.each(["approving", "outcome_unknown"] as const)("refuses while an action is %s, and leaves it alone", async (status) => {
    const p = await propose();
    await claimNow(p.id, p.conversationId, "holder");
    if (status === "outcome_unknown") await repo.finish(A, p.id, "holder", "outcome_unknown");
    expect(await repo.cancelForConversation(A, p.conversationId)).toEqual({ cancelled: 0, blocked: true });
    expect(await reload(p.id)).toMatchObject({ status });
  });

  it("racing an approval: either the approval won and the deletion is refused, or the cancel won and nothing can be approved", async () => {
    for (let round = 0; round < 10; round++) {
      const p = await propose();
      const [claim, cancel] = await Promise.all([claimNow(p.id, p.conversationId, "r"), repo.cancelForConversation(A, p.conversationId)]);
      const row = await reload(p.id);
      if (claim.kind === "claimed") {
        expect(row.status).toBe("approving");
        expect(cancel.blocked).toBe(true);
      } else {
        expect(row.status).toBe("cancelled");
        expect(cancel).toEqual({ cancelled: 1, blocked: false });
      }
    }
  });
});

describe("terminal states are final", () => {
  it.each(ACTION_STATUSES.filter(isTerminal))("%s: no repository method moves it anywhere", async (status) => {
    const p = await inState(status);
    const before = await reload(p.id);
    await claimNow(p.id, p.conversationId, "r");
    await repo.reject(A, p.conversationId, p.id);
    await repo.finish(A, p.id, "holder", "succeeded", { result: { bookingId: "x" } });
    await repo.releaseClaim(A, p.id, "holder");
    await repo.resolveUnknown(A, p.id, "succeeded", { result: { bookingId: "x" } });
    await repo.expireDue(A, p.conversationId, later(3_600_000));
    await repo.recoverLostClaims(A, p.conversationId, later(3_600_000));
    await repo.supersedeProposed(A, p.conversationId);
    await repo.cancelForConversation(A, p.conversationId);
    const after = await reload(p.id);
    expect(after.status).toBe(status);
    expect(after.history).toEqual(before.history);
  });
});

describe("history", () => {
  it("records every move with its time and request, and stays bounded", async () => {
    const p = await propose();
    for (let i = 0; i < MAX_ACTION_HISTORY + 5; i++) {
      await claimNow(p.id, p.conversationId, `r${i}`);
      await repo.releaseClaim(A, p.id, `r${i}`);
    }
    const row = await reload(p.id);
    expect(row.history).toHaveLength(MAX_ACTION_HISTORY);
    expect(row.history.at(-1)).toMatchObject({ status: "proposed", requestId: `r${MAX_ACTION_HISTORY + 4}` });
    expect(row.status).toBe("proposed");
  });
});
