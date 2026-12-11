/*
 * Phase 5c over HTTP: booking proposals (POST /conversations/:id/booking-proposals), conversation GET with its actions,
 * and conversation DELETE with the decision-6 rules. Real driver authentication against a stub EV Spot server, a real
 * throwaway database, and an in-process fake of the EV Spot data API (which also proves no booking is ever created).
 */
import mongoose, { Types } from "mongoose";
import request from "supertest";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { createApp } from "../../app.js";
import { AgentDatabase } from "../../shared/config/db.js";
import { CAR_ID, car, fakeEvSpotApi, S1, says, ScriptedLlm, slotsFor } from "../../test/fakes.js";
import { DRIVER_ID, meReply, OTHER_DRIVER_ID, OWNER_ID, startStubServer, type StubServer, TOKEN } from "../../test/stubServer.js";
import { Orchestrator } from "../agent/orchestration/orchestrator.js";
import { createDriverTools } from "../agent/tools/index.js";
import { DriverAuthService } from "../auth/services/driverAuth.service.js";
import { Conversation } from "../conversation/models/conversation.model.js";
import { ensureAgentIndexes } from "../conversation/models/index.js";
import { Message } from "../conversation/models/message.model.js";
import { ToolExecution } from "../conversation/models/toolExecution.model.js";
import { ConversationRepository } from "../conversation/repositories/conversation.repository.js";
import { MessageRepository } from "../conversation/repositories/message.repository.js";
import { ToolExecutionRepository } from "../conversation/repositories/toolExecution.repository.js";
import { ConversationService } from "../conversation/services/conversation.service.js";
import { EvSpotApiError, EvSpotUnavailableError } from "../evspot/errors.js";
import type { BookingQuote } from "../evspot/evspot.api.js";
import { EvSpotClient } from "../evspot/evspot.client.js";
import { ACTION_CLAIM_LEASE_MS } from "./action.constants.js";
import { PendingAction } from "./models/pendingAction.model.js";
import { PendingActionRepository } from "./repositories/pendingAction.repository.js";
import { parseBookingParams } from "./rules/bookingParams.js";
import { type ApprovalApi, ApprovalService } from "./services/approval.service.js";
import { type ProposalReads, ProposalService } from "./services/proposal.service.js";
import { ReconcileService } from "./services/reconcile.service.js";

const logger = { info: vi.fn(), warn: vi.fn(), error: vi.fn() };
const database = new AgentDatabase(process.env.MONGODB_URI!.replace(/\/[^/?]+(\?|$)/, "/evspot_agent_proposals_test$1"));
const actions = new PendingActionRepository();
const conversationsRepo = new ConversationRepository();
let evspot: StubServer;

const quote = (over: Partial<BookingQuote> = {}): BookingQuote => ({
  batteryKwh: 40,
  socCurrent: 20,
  socTarget: 80,
  energyKwh: 24,
  tariffPaisePerKwh: 1800,
  estimatedCostPaise: 43200,
  bookingFeePaise: 3000,
  amountPaise: 3000,
  chargerIndex: 0,
  chargerId: "EVS-d1-C1",
  ...over,
});

function build(opts: { over?: Parameters<typeof fakeEvSpotApi>[0]; quote?: ReturnType<typeof vi.fn>; wallet?: ReturnType<typeof vi.fn>; steps?: ConstructorParameters<typeof ScriptedLlm>[0] } = {}) {
  const fake = fakeEvSpotApi(opts.over);
  const booking = {
    bookingQuote: opts.quote ?? vi.fn(async () => quote()),
    walletBalance: opts.wallet ?? vi.fn(async () => ({ balancePaise: 12_000 })),
    listBookings: vi.fn(async () => []),
    closeBookingRequest: vi.fn(async () => ({ outcome: "unprovable" as const })),
    createBooking: vi.fn(async () => {
      throw new Error("a proposal must never create a booking");
    }),
  };
  const api = { ...fake.api, ...booking };
  const orchestrator = new Orchestrator(new ScriptedLlm(opts.steps ?? [says("Hello!")]), createDriverTools(fake.api, logger), { maxIterations: 3, maxToolCalls: 4, llmTimeoutMs: 30_000 }, logger);
  const conversations = new ConversationService(
    conversationsRepo,
    new MessageRepository(),
    new ToolExecutionRepository(),
    actions,
    orchestrator,
    fake.api,
    { retentionDays: 30, historyMessages: 8, turnTimeoutMs: 60_000 },
    logger,
  );
  const proposals = new ProposalService(actions, conversationsRepo, api as unknown as ProposalReads, { ttlSeconds: 300, retentionDays: 30 }, logger);
  const app = createApp({
    driverAuth: new DriverAuthService(new EvSpotClient(evspot.url, 2000), logger),
    readiness: { check: async () => ({ ready: true, checks: {} }) },
    conversations,
    actions: { proposals, approvals: new ApprovalService(actions, conversationsRepo, api as unknown as ApprovalApi, new ReconcileService(actions, api as never, logger), logger) },
    turnsPerMinute: 10,
    trustProxy: 0,
    rateLimits: false,
  });
  return { app, mocks: { ...fake.mocks, ...booking } };
}
type App = ReturnType<typeof build>["app"];
const as = (id: string) => ({ "X-Session-Role": id, Cookie: `ev_${id}_access=${TOKEN}` });
const newConversation = async (app: App, id = DRIVER_ID) => (await request(app).post("/conversations").set(as(id)).send({})).body.data.conversation.id as string;

const BODY = { stationId: S1, chargerIndex: 0, startsAt: "2026-12-11T09:30:00.000Z", slotDate: "2026-12-11", socCurrent: 20, socTarget: 80, selectedCarId: CAR_ID };
const { selectedCarId: _car, ...REST } = BODY;
const HASH = parseBookingParams({ ...REST, carId: CAR_ID }).paramsHash;
const propose = (app: App, convId: string, body: Record<string, unknown> = BODY, id = DRIVER_ID) => request(app).post(`/conversations/${convId}/booking-proposals`).set(as(id)).send(body);
const get = (app: App, convId: string, id = DRIVER_ID) => request(app).get(`/conversations/${convId}`).set(as(id));
const del = (app: App, convId: string, id = DRIVER_ID) => request(app).delete(`/conversations/${convId}`).set(as(id));
const claim = (actionId: string, convId: string, requestId = "approve-1", now = new Date()) => actions.claim(DRIVER_ID, convId, actionId, HASH, requestId, now, ACTION_CLAIM_LEASE_MS);
const stored = (convId: string) => PendingAction.find({ conversationId: convId }).sort({ createdAt: 1, _id: 1 }).lean();

beforeAll(async () => {
  await database.connect();
  await mongoose.connection.dropDatabase();
  await ensureAgentIndexes();
  evspot = await startStubServer((r) => {
    const id = /ev_([a-f0-9]{24})_access=/.exec(String(r.headers.cookie ?? ""))?.[1];
    if (id === DRIVER_ID || id === OTHER_DRIVER_ID) return meReply(id, "user");
    if (id === OWNER_ID) return meReply(id, "owner");
    return { status: 401, body: { success: false, message: "Please sign in.", code: "UNAUTHENTICATED" } };
  });
});
afterAll(async () => {
  await evspot.close();
  await mongoose.connection.dropDatabase();
  await database.disconnect();
});
beforeEach(async () => {
  await Promise.all([Conversation.deleteMany({}), Message.deleteMany({}), ToolExecution.deleteMany({}), PendingAction.deleteMany({})]);
});

describe("POST /conversations/:id/booking-proposals", () => {
  it("creates a proposal bound to the driver, the conversation and the exact params, with every figure from EV Spot", async () => {
    const { app, mocks } = build();
    const convId = await newConversation(app);
    const before = Date.now();
    const res = await propose(app, convId);
    expect(res.status).toBe(201);
    const a = res.body.data.action;
    expect(a).toMatchObject({
      kind: "booking",
      status: "proposed",
      paramsHash: HASH,
      booking: {
        stationId: S1,
        stationName: "Marine Drive Hub",
        carId: CAR_ID,
        chargerIndex: 0,
        chargerId: "EVS-d1-C1",
        connectorType: "CCS2",
        powerKw: 50,
        startsAt: "2026-12-11T09:30:00.000Z",
        endsAt: "2026-12-11T10:30:00.000Z",
        slotDate: "2026-12-11",
        socCurrent: 20,
        socTarget: 80,
        energyKwh: 24,
        tariffPaisePerKwh: 1800,
        estimatedCostPaise: 43200,
        bookingFeePaise: 3000,
      },
      wallet: { balancePaise: 12_000, sufficient: true },
      notice: "Pay now: ₹30 booking fee. Charging cost is paid after charging. The station must confirm.",
    });
    expect(a.result).toBeUndefined();
    const expires = new Date(a.expiresAt).getTime();
    expect(expires).toBeGreaterThanOrEqual(before + 300_000 - 50);
    expect(expires).toBeLessThanOrEqual(Date.now() + 300_000 + 50);

    const [row] = await stored(convId);
    expect(String(row!.driverId)).toBe(DRIVER_ID);
    expect(row!.live).toBe(true);
    // Every EV Spot read was made as this driver, with the slot date the driver's list came from, for the chosen charger.
    expect(mocks.bookingSlots.mock.calls[0]![1]).toEqual({ stationId: S1, carId: CAR_ID, date: "2026-12-11", chargerIndex: 0 });
    expect(mocks.bookingQuote.mock.calls[0]![1]).toEqual({ stationId: S1, carId: CAR_ID, socCurrent: 20, socTarget: 80, chargerIndex: 0 });
    for (const m of [mocks.listCars, mocks.chargerAvailability, mocks.bookingSlots, mocks.bookingQuote, mocks.walletBalance]) {
      expect((m.mock.calls[0]![0] as { sessionKey: string }).sessionKey).toBe(DRIVER_ID);
    }
    expect(mocks.createBooking).not.toHaveBeenCalled();
    expect(mocks.listBookings).not.toHaveBeenCalled();
    expect(JSON.stringify(row)).not.toContain(TOKEN);
  });

  it("shows the wallet as not sufficient when it is short, and still makes the proposal (EV Spot decides at booking time)", async () => {
    const { app } = build({ wallet: vi.fn(async () => ({ balancePaise: 1000 })) });
    const convId = await newConversation(app);
    const res = await propose(app, convId);
    expect(res.status).toBe(201);
    expect(res.body.data.action.wallet).toMatchObject({ balancePaise: 1000, sufficient: false });
  });

  it.each([
    ["no car", { selectedCarId: undefined }],
    ["target not above current", { socCurrent: 60, socTarget: 60 }],
    ["battery above 99 now", { socCurrent: 100, socTarget: 100 }],
    ["a start without time zone", { startsAt: "2026-12-11T09:30:00" }],
    ["a bad slot date", { slotDate: "11-12-2026" }],
    ["a charger out of range", { chargerIndex: 21 }],
    ["a price", { pricePaise: 1 }],
    ["a driver id", { driverId: OTHER_DRIVER_ID }],
    ["an approval", { approved: true }],
    ["a station that is not an id", { stationId: "abc" }],
  ])("refuses %s with 400 and stores nothing", async (_l, change) => {
    const { app, mocks } = build();
    const convId = await newConversation(app);
    const res = await propose(app, convId, { ...BODY, ...change });
    expect(res.status).toBe(400);
    expect(res.body.code).toBe("VALIDATION");
    expect(await stored(convId)).toHaveLength(0);
    expect(mocks.listCars).not.toHaveBeenCalled();
  });

  it("needs a signed-in driver: 401 without a session, 403 for an owner", async () => {
    const { app } = build();
    const convId = await newConversation(app);
    expect((await request(app).post(`/conversations/${convId}/booking-proposals`).send(BODY)).status).toBe(401);
    expect((await propose(app, convId, BODY, OWNER_ID)).status).toBe(403);
    expect(await stored(convId)).toHaveLength(0);
  });

  it("another driver's conversation is not found, and EV Spot is never asked", async () => {
    const { app, mocks } = build();
    const convId = await newConversation(app, DRIVER_ID);
    const res = await propose(app, convId, BODY, OTHER_DRIVER_ID);
    expect(res.status).toBe(404);
    expect(mocks.listCars).not.toHaveBeenCalled();
    expect(await stored(convId)).toHaveLength(0);
    expect((await propose(app, new Types.ObjectId().toString())).status).toBe(404);
  });

  it("refuses a slot that is not in EV Spot's live list (409 SLOT_UNAVAILABLE) and stores nothing", async () => {
    const { app } = build();
    const convId = await newConversation(app);
    for (const change of [{ startsAt: "2026-12-11T12:30:00.000Z" }, { chargerIndex: 1 }]) {
      const res = await propose(app, convId, { ...BODY, ...change });
      expect(res.status).toBe(409);
      expect(res.body.code).toBe("SLOT_UNAVAILABLE");
    }
    expect(await stored(convId)).toHaveLength(0);
  });

  it("refuses when EV Spot answers for another date than the driver's list", async () => {
    const { app } = build({ over: { bookingSlots: vi.fn(async (_c: unknown, q: { stationId: string }) => slotsFor(q.stationId, "2026-12-12")) } });
    const convId = await newConversation(app);
    const res = await propose(app, convId);
    expect(res.status).toBe(409);
    expect(res.body.code).toBe("SLOT_UNAVAILABLE");
  });

  it("refuses when the quote is for another charger than the slot", async () => {
    const { app } = build({ quote: vi.fn(async () => quote({ chargerId: "EVS-d1-C2" })) });
    const convId = await newConversation(app);
    expect((await propose(app, convId)).body.code).toBe("SLOT_UNAVAILABLE");
    expect(await stored(convId)).toHaveLength(0);
  });

  it("refuses a car that is not the driver's, or has no battery size (404)", async () => {
    for (const cars of [[], [{ ...car, batteryKwh: undefined }]]) {
      const { app } = build({ over: { listCars: vi.fn(async () => cars) } });
      const convId = await newConversation(app);
      const res = await propose(app, convId);
      expect(res.status).toBe(404);
      expect(await stored(convId)).toHaveLength(0);
    }
  });

  it("refuses a station EV Spot does not offer the driver (404)", async () => {
    const { app } = build();
    const convId = await newConversation(app);
    const res = await propose(app, convId, { ...BODY, stationId: new Types.ObjectId().toString() });
    expect(res.status).toBe(404);
    expect(await stored(convId)).toHaveLength(0);
  });

  it("passes on EV Spot's own refusal and outages, storing nothing: 401 session, 400 SOC, 503 unavailable", async () => {
    const cases: [ReturnType<typeof vi.fn>, number][] = [
      [vi.fn(async () => Promise.reject(new EvSpotApiError(401, "UNAUTHENTICATED", "Please sign in."))), 401],
      [vi.fn(async () => Promise.reject(new EvSpotApiError(400, "VALIDATION", "Battery levels are not valid."))), 400],
      [vi.fn(async () => Promise.reject(new EvSpotUnavailableError("timeout"))), 503],
    ];
    for (const [q, status] of cases) {
      const { app } = build({ quote: q });
      const convId = await newConversation(app);
      expect((await propose(app, convId)).status).toBe(status);
      expect(await stored(convId)).toHaveLength(0);
    }
  });

  it("a closed conversation takes no proposals (409 CONVERSATION_CLOSED)", async () => {
    const { app } = build();
    const convId = await newConversation(app);
    await Conversation.updateOne({ _id: convId }, { status: "closed" });
    const res = await propose(app, convId);
    expect(res.status).toBe(409);
    expect(res.body.code).toBe("CONVERSATION_CLOSED");
  });

  it("waits for a running turn (409 CONVERSATION_BUSY)", async () => {
    const { app } = build();
    const convId = await newConversation(app);
    await conversationsRepo.acquireTurnLock(DRIVER_ID, convId, "a-running-turn", new Date(Date.now() + 60_000));
    const res = await propose(app, convId);
    expect(res.status).toBe(409);
    expect(res.body.code).toBe("CONVERSATION_BUSY");
    expect(await stored(convId)).toHaveLength(0);
  });

  it("many proposals at once in one conversation: at most one live proposal results, the rest are told to wait", async () => {
    const { app } = build();
    const convId = await newConversation(app);
    const results = await Promise.all(Array.from({ length: 10 }, () => propose(app, convId)));
    expect(results.filter((r) => r.status === 201).length).toBeGreaterThanOrEqual(1);
    for (const r of results.filter((x) => x.status !== 201)) expect(r.body.code).toBe("CONVERSATION_BUSY");
    expect(await PendingAction.countDocuments({ conversationId: convId, live: true })).toBe(1);
  });
});

describe("supersede and immutability", () => {
  it("changed params make a new hash and supersede the old proposal, whose params stay exactly as they were", async () => {
    const { app } = build();
    const convId = await newConversation(app);
    const first = (await propose(app, convId)).body.data.action;
    const second = (await propose(app, convId, { ...BODY, socTarget: 90 })).body.data.action;
    expect(second.paramsHash).not.toBe(first.paramsHash);
    expect(second.id).not.toBe(first.id);
    const [old, current] = await stored(convId);
    expect(old).toMatchObject({ status: "superseded", paramsHash: first.paramsHash, params: { socTarget: 80 } });
    expect(old!.live).toBeUndefined();
    expect(current).toMatchObject({ status: "proposed", live: true, params: { socTarget: 90 } });
    // The superseded one can no longer be approved, even with its own hash.
    expect((await actions.claim(DRIVER_ID, convId, String(old!._id), first.paramsHash, "late", new Date(), ACTION_CLAIM_LEASE_MS)).kind).toBe("not_claimable");
  });

  it("the same params again also make a fresh proposal (new id, same hash) that supersedes the old one", async () => {
    const { app } = build();
    const convId = await newConversation(app);
    const a = (await propose(app, convId)).body.data.action;
    const b = (await propose(app, convId)).body.data.action;
    expect(b.id).not.toBe(a.id);
    expect(b.paramsHash).toBe(a.paramsHash);
    expect((await stored(convId)).map((x) => x.status)).toEqual(["superseded", "proposed"]);
  });

  it("a failed check leaves the current proposal in place", async () => {
    const { app } = build();
    const convId = await newConversation(app);
    const a = (await propose(app, convId)).body.data.action;
    expect((await propose(app, convId, { ...BODY, startsAt: "2026-12-11T12:30:00.000Z" })).status).toBe(409);
    expect((await stored(convId)).map((x) => [String(x._id), x.status])).toEqual([[a.id, "proposed"]]);
  });

  it.each(["approving", "outcome_unknown"] as const)("never replaces an action that is %s (409 ACTION_IN_PROGRESS)", async (state) => {
    const { app, mocks } = build();
    const convId = await newConversation(app);
    const a = (await propose(app, convId)).body.data.action;
    await claim(a.id, convId);
    if (state === "outcome_unknown") await actions.finish(DRIVER_ID, a.id, "approve-1", "outcome_unknown");
    mocks.listCars.mockClear();
    const res = await propose(app, convId, { ...BODY, socTarget: 90 });
    expect(res.status).toBe(409);
    expect(res.body.code).toBe("ACTION_IN_PROGRESS");
    expect(mocks.listCars).not.toHaveBeenCalled();
    expect((await stored(convId)).map((x) => x.status)).toEqual([state]);
  });

  it("a proposal past its deadline cannot be claimed, and a new one can be made", async () => {
    const { app } = build();
    const convId = await newConversation(app);
    const a = (await propose(app, convId)).body.data.action;
    const after = new Date(new Date(a.expiresAt).getTime() + 1);
    expect((await claim(a.id, convId, "late", after)).kind).toBe("not_claimable");
    await PendingAction.updateOne({ _id: a.id }, { expiresAt: new Date(Date.now() - 1000) });
    const b = await propose(app, convId);
    expect(b.status).toBe(201);
    expect((await stored(convId)).map((x) => x.status)).toEqual(["expired", "proposed"]);
  });
});

describe("GET /conversations/:id with actions", () => {
  it("a conversation without actions is unchanged, with an empty actions list", async () => {
    const { app } = build();
    const convId = await newConversation(app);
    const res = await get(app, convId);
    expect(res.status).toBe(200);
    expect(res.body.data).toMatchObject({ conversation: { id: convId }, messages: [], actions: [] });
  });

  it("returns the live action first, then recent finished ones, with no credentials or internals", async () => {
    const { app } = build();
    const convId = await newConversation(app);
    const first = (await propose(app, convId)).body.data.action;
    const second = (await propose(app, convId, { ...BODY, socTarget: 90 })).body.data.action;
    const res = await get(app, convId);
    expect(res.body.data.actions.map((x: { id: string; status: string }) => [x.id, x.status])).toEqual([
      [second.id, "proposed"],
      [first.id, "superseded"],
    ]);
    const text = JSON.stringify(res.body);
    expect(text).not.toContain(TOKEN);
    for (const key of ["claim", "history", "retainUntil", "driverId", "live", "display"]) expect(text).not.toContain(`"${key}":`);
  });

  it("is not found for another driver, and shows them nothing", async () => {
    const { app } = build();
    const convId = await newConversation(app);
    await propose(app, convId);
    expect((await get(app, convId, OTHER_DRIVER_ID)).status).toBe(404);
  });

  it("marks a proposal past its deadline as expired on read", async () => {
    const { app } = build();
    const convId = await newConversation(app);
    const a = (await propose(app, convId)).body.data.action;
    await PendingAction.updateOne({ _id: a.id }, { expiresAt: new Date(Date.now() - 1000) });
    expect((await get(app, convId)).body.data.actions[0]).toMatchObject({ id: a.id, status: "expired" });
  });

  it("shows an approval whose claim was lost as outcome_unknown, and does not ask EV Spot to reconcile it (Phase 5d)", async () => {
    const { app, mocks } = build();
    const convId = await newConversation(app);
    const a = (await propose(app, convId)).body.data.action;
    await claim(a.id, convId, "approve-1", new Date(Date.now() - ACTION_CLAIM_LEASE_MS - 1000));
    const res = await get(app, convId);
    expect(res.body.data.actions[0]).toMatchObject({ id: a.id, status: "outcome_unknown" });
    expect(res.body.data.actions[0].result).toBeUndefined(); // nothing is claimed about a booking
    expect(mocks.listBookings).not.toHaveBeenCalled();
    expect(mocks.createBooking).not.toHaveBeenCalled();
  });

  it("reports a booking's status only as EV Spot gave it", async () => {
    const { app } = build();
    const convId = await newConversation(app);
    const a = (await propose(app, convId)).body.data.action;
    await claim(a.id, convId);
    await actions.finish(DRIVER_ID, a.id, "approve-1", "succeeded", { result: { bookingId: "6661aa", reference: "BKG-1", bookingStatus: "pending" } });
    expect((await get(app, convId)).body.data.actions[0]).toMatchObject({ status: "succeeded", result: { bookingId: "6661aa", reference: "BKG-1", bookingStatus: "pending" } });
  });
});

describe("DELETE /conversations/:id with actions", () => {
  it("cancels a proposal and deletes the conversation and its actions; the proposal can never be approved", async () => {
    const { app } = build();
    const convId = await newConversation(app);
    const a = (await propose(app, convId)).body.data.action;
    expect((await del(app, convId)).status).toBe(204);
    expect(await Conversation.countDocuments({ _id: convId })).toBe(0);
    expect(await stored(convId)).toHaveLength(0);
    expect((await claim(a.id, convId)).kind).toBe("not_claimable");
    expect((await del(app, convId)).status).toBe(404); // repeating it
  });

  it.each(["approving", "outcome_unknown"] as const)("is refused while an action is %s (409 ACTION_IN_PROGRESS), keeping everything", async (state) => {
    const { app } = build();
    const convId = await newConversation(app);
    const a = (await propose(app, convId)).body.data.action;
    await claim(a.id, convId);
    if (state === "outcome_unknown") await actions.finish(DRIVER_ID, a.id, "approve-1", "outcome_unknown");
    const res = await del(app, convId);
    expect(res.status).toBe(409);
    expect(res.body.code).toBe("ACTION_IN_PROGRESS");
    expect(await Conversation.countDocuments({ _id: convId })).toBe(1);
    expect((await stored(convId)).map((x) => x.status)).toEqual([state]);
    // Once the outcome is known, deleting works, and the retry is the same request.
    if (state === "approving") await actions.finish(DRIVER_ID, a.id, "approve-1", "outcome_unknown");
    await actions.resolveUnknown(DRIVER_ID, a.id, "succeeded", { result: { bookingId: "6661aa", bookingStatus: "pending" } });
    expect((await del(app, convId)).status).toBe(204);
    expect(await stored(convId)).toHaveLength(0);
  });

  it("treats an approval whose claim was lost as unknown, and refuses", async () => {
    const { app } = build();
    const convId = await newConversation(app);
    const a = (await propose(app, convId)).body.data.action;
    await claim(a.id, convId, "approve-1", new Date(Date.now() - ACTION_CLAIM_LEASE_MS - 1000));
    expect((await del(app, convId)).status).toBe(409);
    expect((await stored(convId))[0]).toMatchObject({ status: "outcome_unknown" });
  });

  it("another driver cannot delete it, and nothing of it changes", async () => {
    const { app } = build();
    const convId = await newConversation(app);
    await propose(app, convId);
    expect((await del(app, convId, OTHER_DRIVER_ID)).status).toBe(404);
    expect((await stored(convId)).map((x) => x.status)).toEqual(["proposed"]);
  });

  it("keeps finished actions' records out of the way: a deleted conversation's terminal actions go with it", async () => {
    const { app } = build();
    const convId = await newConversation(app);
    await propose(app, convId);
    await propose(app, convId, { ...BODY, socTarget: 90 });
    expect((await stored(convId)).map((x) => x.status)).toEqual(["superseded", "proposed"]);
    expect((await del(app, convId)).status).toBe(204);
    expect(await stored(convId)).toHaveLength(0);
  });

  it("racing an approval: either the approval wins and the deletion is refused, or the deletion wins and nothing is approved", async () => {
    const { app } = build();
    for (let round = 0; round < 8; round++) {
      const convId = await newConversation(app);
      const a = (await propose(app, convId)).body.data.action;
      const [claimed, deleted] = await Promise.all([claim(a.id, convId, `r${round}`), del(app, convId)]);
      if (claimed.kind === "claimed") {
        expect(deleted.status).toBe(409);
        expect(await Conversation.countDocuments({ _id: convId })).toBe(1);
        expect((await stored(convId))[0]).toMatchObject({ status: "approving" });
        // Clean up so the next round's conversation count stays low.
        await actions.finish(DRIVER_ID, a.id, `r${round}`, "failed_before_create", { failure: { stage: "before_create", code: "TEST" } });
      } else {
        expect(deleted.status).toBe(204);
        expect(await Conversation.countDocuments({ _id: convId })).toBe(0);
        expect(await PendingAction.countDocuments({ conversationId: convId, status: { $in: ["proposed", "approving"] } })).toBe(0);
      }
    }
  });

  it("racing a new proposal: a deleted conversation is never left with a claimable proposal", async () => {
    const { app } = build();
    for (let round = 0; round < 8; round++) {
      const convId = await newConversation(app);
      const [proposed, deleted] = await Promise.all([propose(app, convId), del(app, convId)]);
      expect([201, 404, 409]).toContain(proposed.status);
      expect([204, 409]).toContain(deleted.status);
      if (deleted.status === 204) {
        expect(await Conversation.countDocuments({ _id: convId })).toBe(0);
        expect(await PendingAction.countDocuments({ conversationId: convId, status: "proposed" })).toBe(0);
      }
    }
  });
});

describe("retention", () => {
  it("a turn moves the actions' retention forward with the conversation's", async () => {
    const { app } = build({ steps: [says("Hello!")] });
    const convId = await newConversation(app);
    const a = (await propose(app, convId)).body.data.action;
    await PendingAction.updateOne({ _id: a.id }, { retainUntil: new Date(Date.now() + 86_400_000) });
    const res = await request(app)
      .post(`/conversations/${convId}/messages`)
      .set(as(DRIVER_ID))
      .send({ text: "hi", clientMessageId: `client-msg-${Date.now()}`, context: {} });
    expect(res.status).toBe(200);
    const row = await PendingAction.findById(a.id).lean();
    expect(row!.retainUntil.getTime()).toBeGreaterThan(Date.now() + 29 * 86_400_000);
  });
});
