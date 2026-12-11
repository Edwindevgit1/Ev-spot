/*
 * Walk-in actions (Phase 6b) on the pending-action core, against a throwaway MongoDB: the same collection, the same states
 * and transitions, the same atomic claim and the same one live action per conversation as booking actions, with each kind's
 * own strict params and result. Booking behaviour is covered by pendingAction.test.ts, unchanged.
 */
import mongoose, { Types } from "mongoose";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { AgentDatabase } from "../../shared/config/db.js";
import { parseEnv } from "../../shared/config/env.js";
import { ensureAgentIndexes } from "../conversation/models/index.js";
import { ACTION_CLAIM_LEASE_MS, actionExpiry } from "./action.constants.js";
import { PendingAction } from "./models/pendingAction.model.js";
import { PendingActionRepository } from "./repositories/pendingAction.repository.js";
import { ACTION_STATUSES, isTerminal } from "./rules/actionState.js";
import { parseBookingParams } from "./rules/bookingParams.js";
import { parseWalkInParams } from "./rules/walkInParams.js";

// Its own database: test files run in parallel, and each drops the one it uses.
const database = new AgentDatabase(process.env.MONGODB_URI!.replace(/\/[^/?]+(\?|$)/, "/evspot_agent_walkin_actions_test$1"));
const repo = new PendingActionRepository();
const A = new Types.ObjectId().toString();
const B = new Types.ObjectId().toString();
const conv = () => new Types.ObjectId().toString();
const idOf = (a: { _id: unknown }) => String(a._id);
const later = (ms: number) => new Date(Date.now() + ms);

const STATION = "665f1c2a9b1e4a0012345678";
const CAR = "664a0b1c2d3e4f5a6b7c8d9e";
const booking = parseBookingParams({ stationId: STATION, carId: CAR, chargerIndex: 1, startsAt: "2026-12-11T04:30:00.000Z", slotDate: "2026-12-11", socCurrent: 20, socTarget: 80 });
const walkIn = parseWalkInParams({ stationId: STATION, carId: CAR });
const times = () => ({ expiresAt: actionExpiry(new Date(), 300), retainUntil: later(30 * 86_400_000), requestId: "req-propose" });

type Kind = "booking" | "walk_in";
/** A proposal of either kind. The result is typed by the kind. */
async function propose(kind: Kind, driver = A, conversationId = conv(), t = times()) {
  const r =
    kind === "booking"
      ? await repo.create(driver, conversationId, { kind, params: booking.params, paramsHash: booking.paramsHash, ...t })
      : await repo.create(driver, conversationId, { kind, params: walkIn.params, paramsHash: walkIn.paramsHash, ...t });
  if (r.kind !== "created") throw new Error("expected a new proposal");
  return { action: r.action, id: idOf(r.action), conversationId, hash: r.action.paramsHash };
}
const reload = async (id: string) => (await PendingAction.findById(id).lean())!;
const claim = (p: { id: string; conversationId: string; hash: string }, requestId: string, kind?: Kind, driver = A, hash = p.hash, now = new Date()) =>
  kind === "booking"
    ? repo.claim(driver, p.conversationId, p.id, hash, requestId, now, ACTION_CLAIM_LEASE_MS, kind)
    : kind === "walk_in"
      ? repo.claim(driver, p.conversationId, p.id, hash, requestId, now, ACTION_CLAIM_LEASE_MS, kind)
      : repo.claim(driver, p.conversationId, p.id, hash, requestId, now, ACTION_CLAIM_LEASE_MS);
const statusOf = async (id: string) => (await reload(id)).status;
const walkInResult = { walkInId: "64b0000000000000000000a1", walkInStatus: "requested", requestedAt: new Date() };
const bookingResult = { bookingId: "b-1", reference: "BKG-1", bookingStatus: "pending", bookedAt: new Date(), bookingFeePaise: 3000 };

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

describe("creating booking and walk-in actions", () => {
  it("a booking action is stored as before: its kind, full params, hash, deadline and first history entry", async () => {
    const p = await propose("booking");
    const doc = await reload(p.id);
    expect(doc).toMatchObject({ kind: "booking", status: "proposed", live: true, paramsHash: booking.paramsHash, params: booking.params });
    expect(doc.history).toHaveLength(1);
  });

  it("a booking action created without a kind (as every earlier caller does) is a booking", async () => {
    const r = await repo.create(A, conv(), { params: booking.params, paramsHash: booking.paramsHash, ...times() });
    expect(r.kind === "created" && r.action.kind).toBe("booking");
  });

  it("a walk-in action is stored with its station and car only: no charger, slot, battery levels or fee, not even as empty fields", async () => {
    const p = await propose("walk_in");
    const raw = (await PendingAction.collection.findOne({ _id: new Types.ObjectId(p.id) }))!;
    expect(raw).toMatchObject({ kind: "walk_in", status: "proposed", live: true, paramsHash: walkIn.paramsHash });
    expect(raw.params).toEqual({ stationId: STATION, carId: CAR });
    expect(Object.keys(raw.params).sort()).toEqual(["carId", "stationId"]);
    expect(raw.history).toHaveLength(1);
    expect((raw.expiresAt as Date).getTime() - Date.now()).toBeGreaterThan(290_000);
    expect((raw.expiresAt as Date).getTime() - Date.now()).toBeLessThanOrEqual(300_000);
  });

  it("the agreed proposal deadline is 300 seconds, for either kind", () => {
    expect(parseEnv({ NODE_ENV: "test" }).ACTION_TTL_SECONDS).toBe(300);
    const now = new Date("2026-12-11T10:00:00.000Z");
    expect(actionExpiry(now, 300).toISOString()).toBe("2026-12-11T10:05:00.000Z");
  });

  it("an action of an earlier build (a booking stored before the second kind existed) still loads, claims and finishes", async () => {
    const id = new Types.ObjectId();
    const c = new Types.ObjectId();
    await PendingAction.collection.insertOne({
      _id: id,
      driverId: new Types.ObjectId(A),
      conversationId: c,
      kind: "booking",
      status: "proposed",
      live: true,
      params: booking.params,
      paramsHash: booking.paramsHash,
      expiresAt: later(300_000),
      retainUntil: later(86_400_000),
      history: [{ status: "proposed", at: new Date() }],
      createdAt: new Date(),
      updatedAt: new Date(),
    });
    const claimed = await repo.claim(A, String(c), String(id), booking.paramsHash, "r1", new Date(), ACTION_CLAIM_LEASE_MS, "booking");
    expect(claimed.kind).toBe("claimed");
    const done = await repo.finish(A, String(id), "r1", "succeeded", { result: bookingResult });
    expect(done).toMatchObject({ kind: "booking", status: "succeeded", result: { bookingId: "b-1" } });
  });
});

describe("params are strict for each kind, whichever way the action is made", () => {
  const t = () => times();
  const make = (over: Record<string, unknown>) => ({
    driverId: new Types.ObjectId(A),
    conversationId: new Types.ObjectId(),
    status: "proposed",
    live: true,
    history: [{ status: "proposed", at: new Date() }],
    ...t(),
    ...over,
  });

  it.each([
    ["a walk-in with a charger index", { kind: "walk_in", params: { ...walkIn.params, chargerIndex: 0 }, paramsHash: walkIn.paramsHash }],
    [
      "a walk-in with battery levels and a slot",
      { kind: "walk_in", params: { ...walkIn.params, socCurrent: 20, socTarget: 80, startsAt: "2026-12-11T04:30:00.000Z", slotDate: "2026-12-11" }, paramsHash: walkIn.paramsHash },
    ],
    ["a walk-in with no car", { kind: "walk_in", params: { stationId: STATION }, paramsHash: walkIn.paramsHash }],
    ["a walk-in whose hash is a booking's", { kind: "walk_in", params: walkIn.params, paramsHash: booking.paramsHash }],
    ["a walk-in whose ids are not canonical", { kind: "walk_in", params: { stationId: STATION.toUpperCase(), carId: CAR }, paramsHash: walkIn.paramsHash }],
    ["a booking with a walk-in's params", { kind: "booking", params: walkIn.params, paramsHash: walkIn.paramsHash }],
    ["a booking missing its slot date", { kind: "booking", params: { ...booking.params, slotDate: undefined }, paramsHash: booking.paramsHash }],
    ["a booking whose target is not above its start", { kind: "booking", params: { ...booking.params, socTarget: 10 }, paramsHash: booking.paramsHash }],
    ["a booking whose hash is not its params'", { kind: "booking", params: booking.params, paramsHash: "a".repeat(64) }],
    ["a kind that does not exist", { kind: "payment", params: walkIn.params, paramsHash: walkIn.paramsHash }],
  ])("the model refuses %s, so it is never stored", async (_l, over) => {
    await expect(PendingAction.create(make(over) as never)).rejects.toThrow();
    expect(await PendingAction.countDocuments({})).toBe(0);
  });

  it("the repository refuses them too (a ValidationError), and nothing is stored", async () => {
    const c = conv();
    await expect(repo.create(A, c, { kind: "walk_in", params: { ...walkIn.params, chargerIndex: 0 } as never, paramsHash: walkIn.paramsHash, ...t() })).rejects.toThrow();
    await expect(repo.create(A, c, { kind: "walk_in", params: walkIn.params, paramsHash: "b".repeat(64), ...t() })).rejects.toThrow();
    await expect(repo.create(A, c, { params: walkIn.params as never, paramsHash: walkIn.paramsHash, ...t() })).rejects.toThrow();
    expect(await PendingAction.countDocuments({})).toBe(0);
  });

  it("a result of the other kind is refused when the action is made or saved", async () => {
    const ok = (await PendingAction.create(make({ kind: "walk_in", params: walkIn.params, paramsHash: walkIn.paramsHash }) as never)).id as string;
    const doc = (await PendingAction.findById(ok))!;
    (doc as unknown as { result: unknown }).result = bookingResult;
    await expect(doc.save()).rejects.toThrow();
    await expect(PendingAction.create(make({ kind: "booking", params: booking.params, paramsHash: booking.paramsHash, result: walkInResult }) as never)).rejects.toThrow();
  });
});

describe("the walk-in display is typed and strict", () => {
  const display = {
    stationName: "Fort Kochi Fast",
    stationCode: "EVS-d3",
    carLabel: "Nexon · KL-07-AB-1",
    carConnectorType: "CCS2",
    tariffPaisePerKwh: 1800,
    ownerReportedStatus: "available",
    chargers: { total: 2, recordedFree: 2, compatible: 2, recordedFreeCompatible: 2 },
    compatibleChargers: [{ connectorType: "CCS2", powerKw: 120, current: "DC", recordedOccupancy: "free" }],
    checkedAt: new Date("2026-12-10T05:00:00.000Z"),
  };
  const make = (over: Record<string, unknown>) => ({
    driverId: new Types.ObjectId(A),
    conversationId: new Types.ObjectId(),
    kind: "walk_in",
    status: "proposed",
    live: true,
    params: walkIn.params,
    paramsHash: walkIn.paramsHash,
    history: [{ status: "proposed", at: new Date() }],
    ...times(),
    ...over,
  });

  it("a walk-in action stores exactly what a walk-in review shows, and reads it back", async () => {
    const r = await repo.create(A, conv(), { kind: "walk_in", params: walkIn.params, paramsHash: walkIn.paramsHash, display: display as never, ...times() });
    expect(r.kind).toBe("created");
    const doc = await reload(r.kind === "created" ? idOf(r.action) : "");
    expect(doc.display).toMatchObject({
      stationName: "Fort Kochi Fast",
      ownerReportedStatus: "available",
      chargers: { total: 2, recordedFreeCompatible: 2 },
      compatibleChargers: [{ connectorType: "CCS2", powerKw: 120 }],
    });
    expect(JSON.stringify(doc.display)).not.toMatch(/chargerId|chargerIndex|bookingFee|walletBalance|estimatedCost|startsAt/);
  });

  it.each([
    ["a booking fee", { bookingFeePaise: 3000 }],
    ["a wallet balance", { walletBalancePaise: 12000 }],
    ["a charger id", { chargerId: "EVS-d3-C1" }],
    ["an energy estimate", { energyKwh: 24, estimatedCostPaise: 43200 }],
    ["a slot end", { endsAt: new Date() }],
    ["an owner status that does not exist", { ownerReportedStatus: "free" }],
    ["a negative tariff", { tariffPaisePerKwh: -1 }],
    ["no station name", { stationName: undefined }],
    ["no check time", { checkedAt: undefined }],
  ])("a walk-in display with %s is refused, so it is never stored", async (_l, over) => {
    await expect(PendingAction.create(make({ display: { ...display, ...over } }) as never)).rejects.toThrow();
    expect(await PendingAction.countDocuments({})).toBe(0);
  });

  it.each([
    ["a charger index on a compatible charger", { compatibleChargers: [{ connectorType: "CCS2", current: "DC", recordedOccupancy: "free", chargerIndex: 0 }] }],
    ["a charger id on a compatible charger", { compatibleChargers: [{ connectorType: "CCS2", current: "DC", recordedOccupancy: "free", chargerId: "EVS-d3-C1" }] }],
    ["a key nothing knows", { somethingElse: 1 }],
    ["an extra count", { chargers: { total: 2, recordedFree: 2, compatible: 2, recordedFreeCompatible: 2, selected: 0 } }],
  ])("the repository refuses a walk-in display with %s, instead of quietly dropping it", async (_l, over) => {
    await expect(repo.create(A, conv(), { kind: "walk_in", params: walkIn.params, paramsHash: walkIn.paramsHash, display: { ...display, ...over } as never, ...times() })).rejects.toThrow();
    expect(await PendingAction.countDocuments({})).toBe(0);
  });

  it("a booking action's display is stored as it always was (the walk-in rules do not apply to it)", async () => {
    const r = await repo.create(A, conv(), {
      params: booking.params,
      paramsHash: booking.paramsHash,
      display: { stationName: "Marine Drive Hub", chargerId: "EVS-d1-C1", bookingFeePaise: 3000, walletBalancePaise: 12000, checkedAt: new Date() },
      ...times(),
    });
    expect(r.kind).toBe("created");
    const doc = await reload(r.kind === "created" ? idOf(r.action) : "");
    expect(doc.display).toMatchObject({ chargerId: "EVS-d1-C1", bookingFeePaise: 3000, walletBalancePaise: 12000 });
    expect(doc.display).not.toHaveProperty("compatibleChargers");
    expect(doc.display).not.toHaveProperty("chargers");
  });
});

describe("one live action per conversation, across both kinds", () => {
  it("the index covers every kind: unique on the conversation, for live actions only", async () => {
    const idx = (await PendingAction.collection.indexes()).find((i) => Object.keys(i.key).join() === "conversationId");
    expect(idx).toMatchObject({ unique: true, partialFilterExpression: { live: true } });
  });

  it.each([
    ["a booking, then a walk-in", "booking", "walk_in"],
    ["a walk-in, then a booking", "walk_in", "booking"],
    ["a walk-in, then another walk-in", "walk_in", "walk_in"],
  ] as const)("%s: the second is refused while the first is live", async (_l, first, second) => {
    const p = await propose(first);
    const r =
      second === "booking"
        ? await repo.create(A, p.conversationId, { kind: second, params: booking.params, paramsHash: booking.paramsHash, ...times() })
        : await repo.create(A, p.conversationId, { kind: second, params: walkIn.params, paramsHash: walkIn.paramsHash, ...times() });
    expect(r.kind).toBe("live_exists");
    expect(await PendingAction.countDocuments({ conversationId: p.conversationId })).toBe(1);
  });

  it("many proposals of both kinds at once: exactly one is created", async () => {
    const c = conv();
    const results = await Promise.all(
      Array.from({ length: 20 }, (_, i) =>
        i % 2 === 0
          ? repo.create(A, c, { kind: "booking", params: booking.params, paramsHash: booking.paramsHash, ...times() })
          : repo.create(A, c, { kind: "walk_in", params: walkIn.params, paramsHash: walkIn.paramsHash, ...times() }),
      ),
    );
    expect(results.filter((r) => r.kind === "created")).toHaveLength(1);
    expect(results.filter((r) => r.kind === "live_exists")).toHaveLength(19);
    expect(await PendingAction.countDocuments({ conversationId: c })).toBe(1);
  });

  it("other conversations are independent: each holds its own live action of either kind", async () => {
    await propose("walk_in");
    await propose("booking");
    await propose("walk_in");
    expect(await PendingAction.countDocuments({ live: true })).toBe(3);
  });

  it("finished actions of either kind free the slot", async () => {
    const w = await propose("walk_in");
    await repo.reject(A, w.conversationId, w.id);
    const r = await repo.create(A, w.conversationId, { kind: "booking", params: booking.params, paramsHash: booking.paramsHash, ...times() });
    expect(r.kind).toBe("created");
  });
});

describe("superseding across kinds", () => {
  it("a walk-in proposal supersedes a proposed booking", async () => {
    const b = await propose("booking");
    expect(await repo.supersedeProposed(A, b.conversationId)).toBe(1);
    const w = await repo.create(A, b.conversationId, { kind: "walk_in", params: walkIn.params, paramsHash: walkIn.paramsHash, ...times() });
    expect(w.kind).toBe("created");
    expect(await statusOf(b.id)).toBe("superseded");
    expect((await reload(b.id)).live).toBeUndefined();
    expect(await repo.findLive(A, b.conversationId)).toMatchObject({ kind: "walk_in", status: "proposed" });
  });

  it("a booking proposal supersedes a proposed walk-in", async () => {
    const w = await propose("walk_in");
    expect(await repo.supersedeProposed(A, w.conversationId)).toBe(1);
    const b = await repo.create(A, w.conversationId, { kind: "booking", params: booking.params, paramsHash: booking.paramsHash, ...times() });
    expect(b.kind).toBe("created");
    expect(await statusOf(w.id)).toBe("superseded");
    expect(await repo.findLive(A, w.conversationId)).toMatchObject({ kind: "booking", status: "proposed" });
  });

  it.each(["booking", "walk_in"] as const)("a superseded %s proposal can no longer be approved or rejected", async (kind) => {
    const p = await propose(kind);
    await repo.supersedeProposed(A, p.conversationId);
    expect((await claim(p, "r1")).kind).toBe("not_claimable");
    expect(await repo.reject(A, p.conversationId, p.id)).toBeNull();
    expect(await statusOf(p.id)).toBe("superseded");
  });

  it.each([
    ["booking", "walk_in"],
    ["walk_in", "booking"],
    ["walk_in", "walk_in"],
    ["booking", "booking"],
  ] as const)("a %s being approved is never superseded by a new %s proposal: the new one is refused", async (current, incoming) => {
    const p = await propose(current);
    expect((await claim(p, "r-hold")).kind).toBe("claimed");
    expect(await repo.supersedeProposed(A, p.conversationId)).toBe(0);
    const r =
      incoming === "booking"
        ? await repo.create(A, p.conversationId, { kind: incoming, params: booking.params, paramsHash: booking.paramsHash, ...times() })
        : await repo.create(A, p.conversationId, { kind: incoming, params: walkIn.params, paramsHash: walkIn.paramsHash, ...times() });
    expect(r.kind).toBe("live_exists");
    expect(await reload(p.id)).toMatchObject({ status: "approving", live: true, claim: { requestId: "r-hold" } });
  });

  it.each([
    ["booking", "walk_in"],
    ["walk_in", "booking"],
    ["walk_in", "walk_in"],
  ] as const)("a %s whose outcome is unknown is never superseded by a new %s proposal: the new one is refused", async (current, incoming) => {
    const p = await propose(current);
    await claim(p, "r-hold");
    await repo.finish(A, p.id, "r-hold", "outcome_unknown", { failure: { stage: "after_unknown", code: "TIMEOUT" } });
    expect(await repo.supersedeProposed(A, p.conversationId)).toBe(0);
    const r =
      incoming === "booking"
        ? await repo.create(A, p.conversationId, { kind: incoming, params: booking.params, paramsHash: booking.paramsHash, ...times() })
        : await repo.create(A, p.conversationId, { kind: incoming, params: walkIn.params, paramsHash: walkIn.paramsHash, ...times() });
    expect(r.kind).toBe("live_exists");
    expect(await statusOf(p.id)).toBe("outcome_unknown");
  });

  it("an approval that was lost (its lease ended) is outcome_unknown, and is not superseded either", async () => {
    const p = await propose("walk_in");
    const now = new Date();
    await repo.claim(A, p.conversationId, p.id, p.hash, "r-dead", now, 1000);
    const after = new Date(now.getTime() + 5000);
    expect(await repo.recoverLostClaims(A, p.conversationId, after)).toBe(1);
    expect(await repo.supersedeProposed(A, p.conversationId, after)).toBe(0);
    expect(await statusOf(p.id)).toBe("outcome_unknown");
  });
});

describe("rejection, expiry and cancellation of walk-in actions", () => {
  it("the driver rejects a walk-in proposal; repeating it returns the same rejected action; it can then not be approved", async () => {
    const p = await propose("walk_in");
    const first = await repo.reject(A, p.conversationId, p.id);
    expect(first).toMatchObject({ kind: "walk_in", status: "rejected" });
    expect((await repo.reject(A, p.conversationId, p.id))?.status).toBe("rejected");
    expect((await reload(p.id)).history.map((h) => h.status)).toEqual(["proposed", "rejected"]);
    expect((await claim(p, "r1")).kind).toBe("not_claimable");
    expect((await reload(p.id)).live).toBeUndefined();
  });

  it("a walk-in being approved cannot be rejected", async () => {
    const p = await propose("walk_in");
    await claim(p, "r1");
    expect(await repo.reject(A, p.conversationId, p.id)).toBeNull();
    expect(await statusOf(p.id)).toBe("approving");
  });

  it("a walk-in proposal past its deadline expires lazily (only this conversation's), and can then be neither claimed nor rejected", async () => {
    const stale = await propose("walk_in", A, conv(), { ...times(), expiresAt: later(-1000) });
    const other = await propose("walk_in", A, conv(), { ...times(), expiresAt: later(-1000) });
    expect(await repo.expireDue(A, stale.conversationId)).toBe(1);
    expect(await statusOf(stale.id)).toBe("expired");
    expect(await statusOf(other.id)).toBe("proposed");
    expect((await claim(stale, "r1")).kind).toBe("not_claimable");
    expect(await repo.reject(A, stale.conversationId, stale.id)).toBeNull();
    expect((await reload(stale.id)).live).toBeUndefined();
  });

  it("a walk-in past its deadline cannot be claimed even before expiry was recorded", async () => {
    const p = await propose("walk_in", A, conv(), { ...times(), expiresAt: later(-1) });
    expect((await claim(p, "r1")).kind).toBe("not_claimable");
    expect(await statusOf(p.id)).toBe("proposed");
  });

  it("expiry frees the slot for a proposal of either kind", async () => {
    const p = await propose("walk_in", A, conv(), { ...times(), expiresAt: later(-1000) });
    await repo.expireDue(A, p.conversationId);
    const next = await repo.create(A, p.conversationId, { kind: "booking", params: booking.params, paramsHash: booking.paramsHash, ...times() });
    expect(next.kind).toBe("created");
  });

  it("expiry never touches a walk-in being approved or whose outcome is unknown", async () => {
    const p = await propose("walk_in");
    await claim(p, "r1");
    await PendingAction.updateOne({ _id: p.id }, { $set: { expiresAt: later(-1000) } });
    expect(await repo.expireDue(A, p.conversationId)).toBe(0);
    expect(await statusOf(p.id)).toBe("approving");
  });

  it("deleting the conversation cancels a walk-in proposal and allows the deletion", async () => {
    const p = await propose("walk_in");
    expect(await repo.cancelForConversation(A, p.conversationId)).toEqual({ cancelled: 1, blocked: false });
    expect(await statusOf(p.id)).toBe("cancelled");
    expect((await reload(p.id)).live).toBeUndefined();
    expect((await claim(p, "r1")).kind).toBe("not_claimable");
  });

  it.each(["approving", "outcome_unknown"] as const)("deleting the conversation is blocked while a walk-in is %s, and its record is kept", async (state) => {
    const p = await propose("walk_in");
    await claim(p, "r1");
    if (state === "outcome_unknown") await repo.finish(A, p.id, "r1", "outcome_unknown", { failure: { stage: "after_unknown", code: "TIMEOUT" } });
    expect(await repo.cancelForConversation(A, p.conversationId)).toEqual({ cancelled: 0, blocked: true });
    expect(await repo.deleteForConversation(A, p.conversationId)).toBe(0);
    expect(await statusOf(p.id)).toBe(state);
  });

  it("deleting removes the finished actions of either kind, and keeps the one that may exist", async () => {
    const c = conv();
    const w = await propose("walk_in", A, c);
    await repo.reject(A, c, w.id);
    const b = await propose("booking", A, c);
    await claim(b, "r1");
    expect(await repo.deleteForConversation(A, c)).toBe(1);
    expect(await PendingAction.findById(w.id)).toBeNull();
    expect(await statusOf(b.id)).toBe("approving");
  });
});

describe("the approval claim and its fencing, for walk-in actions", () => {
  it("20 parallel approvals: exactly one claims it, the other 19 see it already approving", async () => {
    const p = await propose("walk_in");
    const results = await Promise.all(Array.from({ length: 20 }, (_, i) => claim(p, `req-${i}`, "walk_in")));
    expect(results.filter((r) => r.kind === "claimed")).toHaveLength(1);
    const losers = results.filter((r) => r.kind === "not_claimable");
    expect(losers).toHaveLength(19);
    for (const l of losers) expect(l.action).toMatchObject({ kind: "walk_in", status: "approving" });
    const doc = await reload(p.id);
    expect(doc.status).toBe("approving");
    expect(doc.history.filter((h) => h.status === "approving")).toHaveLength(1);
  });

  it("only with the exact hash, in its own conversation, as its own driver, and before its deadline", async () => {
    const p = await propose("walk_in");
    expect((await claim(p, "r1", "walk_in", A, "c".repeat(64))).kind).toBe("not_claimable");
    expect((await claim(p, "r1", "walk_in", A, booking.paramsHash)).kind).toBe("not_claimable"); // a booking's hash is not a walk-in's
    expect((await claim({ ...p, conversationId: conv() }, "r1", "walk_in")).kind).toBe("not_claimable");
    const other = await claim(p, "r1", "walk_in", B);
    expect(other).toEqual({ kind: "not_claimable", action: null }); // another driver sees nothing
    expect(await statusOf(p.id)).toBe("proposed");
    expect((await claim(p, "r1", "walk_in")).kind).toBe("claimed");
  });

  it("only the holder can finish it: another request, or a request that is not the holder, changes nothing", async () => {
    const p = await propose("walk_in");
    await claim(p, "r-holder");
    expect(await repo.finish(A, p.id, "r-other", "succeeded", { result: walkInResult })).toBeNull();
    expect(await repo.finish(B, p.id, "r-holder", "succeeded", { result: walkInResult })).toBeNull();
    expect(await statusOf(p.id)).toBe("approving");
    const done = await repo.finish(A, p.id, "r-holder", "succeeded", { result: walkInResult });
    expect(done).toMatchObject({ kind: "walk_in", status: "succeeded", result: { walkInId: walkInResult.walkInId, walkInStatus: "requested" } });
    expect(done?.live).toBeUndefined();
    expect(await repo.finish(A, p.id, "r-holder", "failed_before_create", {})).toBeNull(); // terminal states are final
  });

  it("an approval slower than its lease: the action becomes outcome_unknown, the late holder cannot overwrite it, and it is resolved once", async () => {
    const p = await propose("walk_in");
    const now = new Date();
    await repo.claim(A, p.conversationId, p.id, p.hash, "r-slow", now, 1000);
    expect(await repo.recoverLostClaims(A, p.conversationId, new Date(now.getTime() - 1))).toBe(0); // lease still running
    expect(await repo.recoverLostClaims(A, p.conversationId, new Date(now.getTime() + 5000))).toBe(1);
    expect(await statusOf(p.id)).toBe("outcome_unknown");
    expect(await repo.finish(A, p.id, "r-slow", "succeeded", { result: walkInResult })).toBeNull();
    const readers = await Promise.all(Array.from({ length: 8 }, () => repo.resolveUnknown(A, p.id, "succeeded", { result: walkInResult })));
    expect(readers.filter(Boolean)).toHaveLength(1);
    expect(await reload(p.id)).toMatchObject({ status: "succeeded", result: { walkInId: walkInResult.walkInId } });
  });

  it("a 401 gives the claim back (approving -> proposed): claimable again, and only by a request that holds the claim", async () => {
    const p = await propose("walk_in");
    await claim(p, "r1");
    expect(await repo.releaseClaim(A, p.id, "r-not-holder")).toBeNull();
    expect((await repo.releaseClaim(A, p.id, "r1"))?.status).toBe("proposed");
    expect((await reload(p.id)).claim).toBeUndefined();
    expect((await claim(p, "r2", "walk_in")).kind).toBe("claimed");
  });

  it("terminal states are final for a walk-in too: nothing moves it again", async () => {
    for (const status of ACTION_STATUSES.filter(isTerminal)) {
      const p = await propose("walk_in");
      await PendingAction.updateOne({ _id: p.id }, { $set: { status }, $unset: { live: 1 } });
      expect((await claim(p, "r1")).kind).toBe("not_claimable");
      // Repeating a rejection returns the rejected action unchanged (documented); no other state is rejectable.
      const rejected = await repo.reject(A, p.conversationId, p.id);
      if (status === "rejected") expect(rejected?.status).toBe("rejected");
      else expect(rejected).toBeNull();
      expect(await repo.finish(A, p.id, "r1", "succeeded", {})).toBeNull();
      expect(await repo.resolveUnknown(A, p.id, "succeeded", {})).toBeNull();
      expect(await statusOf(p.id)).toBe(status);
    }
  });
});

describe("each executor only reaches its own kind", () => {
  it("claiming with the other kind finds nothing: the action stays proposed and unclaimed", async () => {
    const w = await propose("walk_in");
    const b = await propose("booking");
    expect(await claim(w, "r1", "booking")).toEqual({ kind: "not_claimable", action: null });
    expect(await claim(b, "r1", "walk_in")).toEqual({ kind: "not_claimable", action: null });
    for (const id of [w.id, b.id]) expect(await reload(id)).toMatchObject({ status: "proposed", live: true });
    expect((await reload(w.id)).claim).toBeUndefined();
    expect((await claim(w, "r2", "walk_in")).kind).toBe("claimed");
    expect((await claim(b, "r2", "booking")).kind).toBe("claimed");
  });

  it("rejecting with the other kind finds nothing and changes nothing", async () => {
    const w = await propose("walk_in");
    expect(await repo.reject(A, w.conversationId, w.id, undefined, "booking")).toBeNull();
    expect(await statusOf(w.id)).toBe("proposed");
    expect((await repo.reject(A, w.conversationId, w.id, undefined, "walk_in"))?.status).toBe("rejected");
  });

  it("a booking result can only finish a booking action, and a walk-in result only a walk-in action", async () => {
    const w = await propose("walk_in");
    const b = await propose("booking");
    await claim(w, "r1");
    await claim(b, "r1");
    expect(await repo.finish(A, w.id, "r1", "succeeded", { result: bookingResult })).toBeNull();
    expect(await repo.finish(A, b.id, "r1", "succeeded", { result: walkInResult })).toBeNull();
    expect(await statusOf(w.id)).toBe("approving");
    expect(await statusOf(b.id)).toBe("approving");
    expect((await reload(w.id)).result).toBeUndefined();
    expect((await repo.finish(A, w.id, "r1", "succeeded", { result: walkInResult }))?.kind).toBe("walk_in");
    expect((await repo.finish(A, b.id, "r1", "succeeded", { result: bookingResult }))?.kind).toBe("booking");
  });

  it("a malformed result is refused before anything is written, and so is one that carries no id", async () => {
    const w = await propose("walk_in");
    await claim(w, "r1");
    await expect(repo.finish(A, w.id, "r1", "succeeded", { result: { walkInId: "not-an-id", walkInStatus: "requested" } as never })).rejects.toThrow();
    await expect(repo.finish(A, w.id, "r1", "succeeded", { result: { walkInId: walkInResult.walkInId, walkInStatus: "requested", bookingFeePaise: 3000 } as never })).rejects.toThrow();
    await expect(repo.finish(A, w.id, "r1", "succeeded", { result: { reference: "x" } as never })).rejects.toThrow();
    expect(await statusOf(w.id)).toBe("approving");
  });

  it("a failure fits either kind", async () => {
    const w = await propose("walk_in");
    await claim(w, "r1");
    const done = await repo.finish(A, w.id, "r1", "failed_before_create", { failure: { stage: "before_create", code: "ALREADY_ACTIVE", message: "You already have a walk-in in progress." } });
    expect(done).toMatchObject({ kind: "walk_in", status: "failed_before_create", failure: { code: "ALREADY_ACTIVE" } });
  });
});

describe("driver isolation holds for walk-in actions", () => {
  it("another driver's walk-in action is absent to every method, and nothing of it changes", async () => {
    const p = await propose("walk_in");
    expect(await repo.findOwned(B, p.id)).toBeNull();
    expect(await repo.findLive(B, p.conversationId)).toBeNull();
    expect(await repo.listForConversation(B, p.conversationId, 10)).toEqual([]);
    expect(await repo.reject(B, p.conversationId, p.id)).toBeNull();
    expect(await repo.supersedeProposed(B, p.conversationId)).toBe(0);
    expect(await repo.cancelForConversation(B, p.conversationId)).toEqual({ cancelled: 0, blocked: false });
    expect(await repo.expireDue(B, p.conversationId, later(10 * 60_000))).toBe(0);
    expect(await statusOf(p.id)).toBe("proposed");
  });

  it("the live action and the list show both kinds of this conversation, newest first", async () => {
    const c = conv();
    const b = await propose("booking", A, c);
    await repo.supersedeProposed(A, c);
    const w = await propose("walk_in", A, c);
    expect(await repo.findLive(A, c)).toMatchObject({ kind: "walk_in" });
    expect((await repo.listForConversation(A, c, 10)).map((a) => [a.kind, a.status])).toEqual([
      ["walk_in", "proposed"],
      ["booking", "superseded"],
    ]);
    expect([idOf(b.action), idOf(w.action)]).not.toEqual([]);
  });
});
