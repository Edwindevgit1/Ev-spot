/*
 * Phase 6c over HTTP: walk-in proposals (POST /conversations/:id/walk-in-proposals). Real driver authentication against a stub
 * EV Spot server, a real throwaway database, and an in-process fake of EV Spot's read APIs. The fake also has a walk-in write
 * that throws, which proves a proposal never opens a walk-in.
 */
import mongoose, { Types } from "mongoose";
import request from "supertest";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { createApp } from "../../app.js";
import { AgentDatabase } from "../../shared/config/db.js";
import { CAR_ID, car, fakeEvSpotApi, S1, S2, S3, says, ScriptedLlm } from "../../test/fakes.js";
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
import type { EvSpotWalkIn } from "../evspot/evspot.api.js";
import { EvSpotClient } from "../evspot/evspot.client.js";
import { PendingAction } from "./models/pendingAction.model.js";
import { PendingActionRepository } from "./repositories/pendingAction.repository.js";
import { parseBookingParams } from "./rules/bookingParams.js";
import { parseWalkInParams } from "./rules/walkInParams.js";
import { type ApprovalApi, ApprovalService } from "./services/approval.service.js";
import { type ProposalReads, ProposalService } from "./services/proposal.service.js";
import { ReconcileService } from "./services/reconcile.service.js";
import type { WalkInProposalReads } from "./services/walkInCheck.js";
import { WalkInProposalService } from "./services/walkInProposal.service.js";

const logger = { info: vi.fn(), warn: vi.fn(), error: vi.fn() };
const database = new AgentDatabase(process.env.MONGODB_URI!.replace(/\/[^/?]+(\?|$)/, "/evspot_agent_walkin_proposals_test$1"));
const actions = new PendingActionRepository();
const conversationsRepo = new ConversationRepository();
let evspot: StubServer;

const walkInDto = (over: Partial<EvSpotWalkIn> = {}): EvSpotWalkIn => ({
  id: "64b0000000000000000000a1",
  active: true,
  status: "requested",
  stationId: S1,
  stationName: "Marine Drive Hub",
  carLabel: "Nexon",
  tariffPaisePerKwh: 1200,
  requestedAt: "2026-12-11T06:00:00.000Z",
  ...over,
});

function build(opts: { over?: Parameters<typeof fakeEvSpotApi>[0]; walkIns?: ReturnType<typeof vi.fn>; rateLimits?: boolean } = {}) {
  const fake = fakeEvSpotApi(opts.over);
  const walkInApi = {
    listWalkIns: opts.walkIns ?? vi.fn(async () => []),
    createWalkIn: vi.fn(async () => {
      throw new Error("a proposal must never open a walk-in");
    }),
  };
  const booking = {
    // Working, for the booking proposals the mixed-kind tests make; the walk-in tests assert they are never called.
    bookingQuote: vi.fn(async () => ({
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
    })),
    walletBalance: vi.fn(async () => ({ balancePaise: 12_000 })),
    listBookings: vi.fn(async () => []),
    closeBookingRequest: vi.fn(async () => ({ outcome: "unprovable" as const })),
    createBooking: vi.fn(async () => {
      throw new Error("a proposal must never create a booking");
    }),
  };
  const api = { ...fake.api, ...walkInApi, ...booking };
  const orchestrator = new Orchestrator(new ScriptedLlm([says("Hello!")]), createDriverTools(fake.api, logger), { maxIterations: 3, maxToolCalls: 4, llmTimeoutMs: 30_000 }, logger);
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
  const options = { ttlSeconds: 300, retentionDays: 30 };
  const app = createApp({
    driverAuth: new DriverAuthService(new EvSpotClient(evspot.url, 2000), logger),
    readiness: { check: async () => ({ ready: true, checks: {} }) },
    conversations,
    actions: {
      proposals: new ProposalService(actions, conversationsRepo, api as unknown as ProposalReads, options, logger),
      approvals: new ApprovalService(actions, conversationsRepo, api as unknown as ApprovalApi, new ReconcileService(actions, api as never, logger), logger),
      // The whole fake, write included: if the service ever called createWalkIn, the test would fail.
      walkInProposals: new WalkInProposalService(actions, conversationsRepo, api as unknown as WalkInProposalReads, options, logger),
    },
    turnsPerMinute: 10,
    trustProxy: 0,
    rateLimits: opts.rateLimits ?? false,
  });
  return { app, mocks: { ...fake.mocks, ...walkInApi, ...booking } };
}
type App = ReturnType<typeof build>["app"];
const as = (id: string) => ({ "X-Session-Role": id, Cookie: `ev_${id}_access=${TOKEN}` });
const newConversation = async (app: App, id = DRIVER_ID) => (await request(app).post("/conversations").set(as(id)).send({})).body.data.conversation.id as string;

const BODY = { stationId: S3, selectedCarId: CAR_ID };
const HASH = parseWalkInParams({ stationId: S3, carId: CAR_ID }).paramsHash;
const walkIn = (app: App, convId: string, body: Record<string, unknown> = BODY, id = DRIVER_ID) => request(app).post(`/conversations/${convId}/walk-in-proposals`).set(as(id)).send(body);
const bookingProposal = (app: App, convId: string) =>
  request(app)
    .post(`/conversations/${convId}/booking-proposals`)
    .set(as(DRIVER_ID))
    .send({ stationId: S1, chargerIndex: 0, startsAt: "2026-12-11T09:30:00.000Z", slotDate: "2026-12-11", socCurrent: 20, socTarget: 80, selectedCarId: CAR_ID });
const stored = (convId: string) => PendingAction.find({ conversationId: convId }).sort({ createdAt: 1, _id: 1 }).lean();
const writesToEvSpot = (m: ReturnType<typeof build>["mocks"]) => m.createWalkIn.mock.calls.length + m.createBooking.mock.calls.length;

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

describe("POST /conversations/:id/walk-in-proposals", () => {
  it("creates a proposal bound to the driver, the conversation and the station and car only, with every figure from EV Spot", async () => {
    const { app, mocks } = build();
    const convId = await newConversation(app);
    const res = await walkIn(app, convId);
    expect(res.status).toBe(201);
    expect(res.body.message).toBe("Walk-in request ready for review");
    const a = res.body.data.action;
    expect(a).toMatchObject({ kind: "walk_in", status: "proposed", paramsHash: HASH });
    expect(a.walkIn).toEqual({
      stationId: S3,
      stationName: "Fort Kochi Fast",
      carId: CAR_ID,
      carLabel: "Nexon · KL-07-AB-1",
      carConnectorType: "CCS2",
      tariffPaisePerKwh: 1800,
      ownerReportedStatus: "available",
      chargers: { total: 2, recordedFree: 2, compatible: 2, recordedFreeCompatible: 2 },
      compatibleChargers: [
        { connectorType: "CCS2", powerKw: 120, current: "DC", recordedOccupancy: "free" },
        { connectorType: "CCS2", powerKw: 60, current: "DC", recordedOccupancy: "free" },
      ],
      checkedAt: "2026-12-10T05:00:00.000Z",
    });
    expect(a.warnings).toEqual([]);
    expect(a.notice).toMatch(/Nothing is charged now/);
    expect(a.availabilityNotice).toMatch(/not a live reading/);

    // The stored action: the immutable station and car, their canonical hash, the 300 s deadline, the driver and conversation.
    const [doc] = await stored(convId);
    expect(doc).toMatchObject({ kind: "walk_in", status: "proposed", live: true, paramsHash: HASH, params: { stationId: S3, carId: CAR_ID } });
    expect(String(doc!.driverId)).toBe(DRIVER_ID);
    expect(String(doc!.conversationId)).toBe(convId);
    expect(Object.keys(doc!.params).sort()).toEqual(["carId", "stationId"]);
    const ttl = doc!.expiresAt.getTime() - doc!.createdAt.getTime();
    expect(ttl).toBeGreaterThanOrEqual(299_000);
    expect(ttl).toBeLessThanOrEqual(301_000);
    expect(a.expiresAt).toBe(doc!.expiresAt.toISOString());

    // EV Spot was only read, as this driver, for this station and car.
    expect(mocks.listCars).toHaveBeenCalledTimes(1);
    expect(mocks.chargerAvailability).toHaveBeenCalledTimes(1);
    expect(mocks.chargerAvailability.mock.calls[0]![1]).toEqual([S3]);
    expect(mocks.chargerAvailability.mock.calls[0]![2]).toBe(CAR_ID);
    expect(mocks.listWalkIns).toHaveBeenCalledTimes(1);
    expect(writesToEvSpot(mocks)).toBe(0);
    expect(mocks.bookingQuote).not.toHaveBeenCalled();
    expect(mocks.walletBalance).not.toHaveBeenCalled();
    expect(mocks.bookingSlots).not.toHaveBeenCalled();
  });

  it("holds and chooses nothing: no charger, slot, battery level, fee, wallet or estimate, in the response or in the database", async () => {
    const { app } = build();
    const convId = await newConversation(app);
    const res = await walkIn(app, convId);
    const text = JSON.stringify(res.body.data);
    for (const word of ["chargerIndex", "chargerId", "startsAt", "slotDate", "socCurrent", "socTarget", "bookingFeePaise", "walletBalance", "estimatedCost", "amountPaise", "energyKwh"])
      expect(text, word).not.toContain(word);
    const raw = JSON.stringify(await PendingAction.collection.findOne({ conversationId: new Types.ObjectId(convId) }));
    for (const word of ["chargerIndex", "chargerId", "startsAt", "slotDate", "socCurrent", "bookingFeePaise", "walletBalancePaise", "estimatedCostPaise"]) expect(raw, word).not.toContain(word);
  });

  it("is a proposal only: nothing is claimed, no walk-in is opened, and the action waits for the driver's own approval", async () => {
    const { app, mocks } = build();
    const convId = await newConversation(app);
    await walkIn(app, convId);
    const [doc] = await stored(convId);
    expect(doc!.claim).toBeUndefined();
    expect(doc!.result).toBeUndefined();
    expect(doc!.history.map((h) => h.status)).toEqual(["proposed"]);
    expect(writesToEvSpot(mocks)).toBe(0);
  });

  it("needs a signed-in driver: 401 without a session, 403 for an owner", async () => {
    const { app } = build();
    const convId = await newConversation(app);
    expect((await request(app).post(`/conversations/${convId}/walk-in-proposals`).send(BODY)).status).toBe(401);
    expect((await walkIn(app, convId, BODY, OWNER_ID)).status).toBe(403);
    expect(await stored(convId)).toHaveLength(0);
  });

  it("another driver's conversation is not found, and EV Spot is never asked", async () => {
    const { app, mocks } = build();
    const convId = await newConversation(app, DRIVER_ID);
    expect((await walkIn(app, convId, BODY, OTHER_DRIVER_ID)).status).toBe(404);
    expect(mocks.listCars).not.toHaveBeenCalled();
    expect(await stored(convId)).toHaveLength(0);
    expect((await walkIn(app, new Types.ObjectId().toString())).status).toBe(404);
  });

  it("a closed conversation takes no proposals (409 CONVERSATION_CLOSED); a running turn makes it wait (409 CONVERSATION_BUSY)", async () => {
    const { app } = build();
    const closed = await newConversation(app);
    await Conversation.updateOne({ _id: closed }, { status: "closed" });
    const c = await walkIn(app, closed);
    expect([c.status, c.body.code]).toEqual([409, "CONVERSATION_CLOSED"]);

    const busy = await newConversation(app);
    await conversationsRepo.acquireTurnLock(DRIVER_ID, busy, "a-running-turn", new Date(Date.now() + 60_000));
    const b = await walkIn(app, busy);
    expect([b.status, b.body.code]).toEqual([409, "CONVERSATION_BUSY"]);
    expect(await stored(busy)).toHaveLength(0);
  });
});

describe("the body is strict: a station and the selected car, nothing else", () => {
  it.each([
    ["a driver id", { ...BODY, driverId: DRIVER_ID }],
    ["a user id", { ...BODY, userId: DRIVER_ID }],
    ["a car id under another name", { stationId: S3, carId: CAR_ID }],
    ["a charger index", { ...BODY, chargerIndex: 0 }],
    ["a slot", { ...BODY, startsAt: "2026-12-11T09:30:00.000Z", slotDate: "2026-12-11" }],
    ["battery levels", { ...BODY, socCurrent: 20, socTarget: 80 }],
    ["a price or a fee", { ...BODY, tariffPaisePerKwh: 1, bookingFeePaise: 0 }],
    ["a distance or a connector", { ...BODY, distanceKm: 0.1, connectorType: "CCS2" }],
    ["a station status", { ...BODY, ownerReportedStatus: "available" }],
    ["an approval", { ...BODY, approved: true }],
    ["a location", { ...BODY, location: { lat: 9.9, lng: 76.2 } }],
    ["no station", { selectedCarId: CAR_ID }],
    ["no car", { stationId: S3 }],
    ["a station that is not an id", { ...BODY, stationId: "Fort Kochi Fast" }],
    ["a car that is not an id", { ...BODY, selectedCarId: "../cars" }],
    ["a number for the station", { ...BODY, stationId: 5 }],
    ["an empty body", {}],
  ])("refuses %s with 400, and nothing is read or stored", async (_l, body) => {
    const { app, mocks } = build();
    const convId = await newConversation(app);
    const res = await walkIn(app, convId, body);
    expect(res.status).toBe(400);
    expect(mocks.listCars).not.toHaveBeenCalled();
    expect(await stored(convId)).toHaveLength(0);
  });

  it("ids are taken in canonical (lower) case: the same request in other case is the same hash", async () => {
    const { app } = build();
    const convId = await newConversation(app);
    const res = await walkIn(app, convId, { stationId: S3.toUpperCase(), selectedCarId: CAR_ID.toUpperCase() });
    expect(res.status).toBe(201);
    expect(res.body.data.action.paramsHash).toBe(HASH);
  });
});

describe("what EV Spot decides, the agent repeats: the car, the station, the connector and the walk-in already in progress", () => {
  it("refuses a car that is not the driver's, or has no battery size (404), storing nothing", async () => {
    for (const cars of [[], [{ ...car, id: "64b0000000000000000000c9" }], [{ ...car, batteryKwh: undefined }]]) {
      const { app } = build({ over: { listCars: vi.fn(async () => cars) } });
      const convId = await newConversation(app);
      const res = await walkIn(app, convId);
      expect([res.status, res.body.code]).toEqual([404, "NOT_FOUND"]);
      expect(res.body.message).toMatch(/can't be used for a walk-in/);
      expect(await stored(convId)).toHaveLength(0);
    }
  });

  it("refuses a station EV Spot does not offer the driver (404), and does not hold a walk-in-less proposal", async () => {
    const { app } = build();
    const convId = await newConversation(app);
    const res = await walkIn(app, convId, { stationId: "64b0000000000000000000ff", selectedCarId: CAR_ID });
    expect([res.status, res.body.code]).toEqual([404, "NOT_FOUND"]);
    expect(res.body.message).toMatch(/can't take walk-in requests/);
    expect(await stored(convId)).toHaveLength(0);
  });

  it("refuses a station with no charger that fits the car's connector (400), whatever the model or the client says", async () => {
    const noFit = vi.fn(async (_c: unknown, ids: string[]) => ({
      checkedAt: "2026-12-10T05:00:00.000Z",
      physicalAvailability: "not_verified" as const,
      notice: "n",
      stations: [
        {
          stationId: ids[0]!,
          name: "Slow Only",
          tariffPaisePerKwh: 900,
          ownerReportedStatus: "available" as const,
          chargers: [{ chargerIndex: 0, chargerId: "X-C1", connectorType: "Type 2", current: "AC" as const, compatibleWithCar: false, recordedOccupancy: "free" as const }],
          summary: { chargers: 1, recordedFree: 1, compatible: 0, recordedFreeCompatible: 0 },
        },
      ],
      unavailableStationIds: [],
    }));
    const { app } = build({ over: { chargerAvailability: noFit } });
    const convId = await newConversation(app);
    const res = await walkIn(app, convId);
    expect([res.status, res.body.code]).toEqual([400, "VALIDATION"]);
    expect(res.body.message).toMatch(/no charger that fits your car/);
    expect(await stored(convId)).toHaveLength(0);
  });

  it("refuses while the driver has a walk-in in progress at EV Spot (409 ALREADY_ACTIVE); a finished one does not count", async () => {
    const active = build({ walkIns: vi.fn(async () => [walkInDto({ active: true })]) });
    const a = await newConversation(active.app);
    const res = await walkIn(active.app, a);
    expect([res.status, res.body.code]).toEqual([409, "ALREADY_ACTIVE"]);
    expect(res.body.message).toMatch(/walk-in in progress/);
    expect(await stored(a)).toHaveLength(0);

    const done = build({ walkIns: vi.fn(async () => [walkInDto({ active: false, status: "completed" })]) });
    expect((await walkIn(done.app, await newConversation(done.app))).status).toBe(201);
  });

  it("passes on EV Spot's own refusal and outages, storing nothing: 401 session, 429 limit, 503 unavailable", async () => {
    const cases: [Parameters<typeof build>[0], number][] = [
      [{ over: { listCars: vi.fn(async () => Promise.reject(new EvSpotApiError(401, "UNAUTHENTICATED", "Please sign in."))) } }, 401],
      [{ over: { chargerAvailability: vi.fn(async () => Promise.reject(new EvSpotApiError(429, "RATE_LIMITED", "Too many requests."))) } }, 429],
      [{ walkIns: vi.fn(async () => Promise.reject(new EvSpotUnavailableError("timeout"))) }, 503],
    ];
    for (const [opts, status] of cases) {
      const { app } = build(opts);
      const convId = await newConversation(app);
      expect((await walkIn(app, convId)).status).toBe(status);
      expect(await stored(convId)).toHaveLength(0);
    }
  });
});

describe("warnings are shown, not turned into refusals", () => {
  it("an owner who reports the station busy: a warning, and the proposal is made (the owner decides)", async () => {
    const { app } = build();
    const convId = await newConversation(app);
    const res = await walkIn(app, convId, { stationId: S2, selectedCarId: CAR_ID });
    expect(res.status).toBe(201);
    expect(res.body.data.action.walkIn).toMatchObject({ ownerReportedStatus: "busy", stationName: "Kaloor Budget", chargers: { total: 2, recordedFree: 2, compatible: 1, recordedFreeCompatible: 1 } });
    expect(res.body.data.action.walkIn.compatibleChargers).toEqual([{ connectorType: "CCS2", powerKw: 30, current: "DC", recordedOccupancy: "free" }]);
    expect(res.body.data.action.warnings).toEqual(["The owner reports this station as busy. You can still ask: the owner decides."]);
  });

  it("no free charger recorded for the car: a warning, and the proposal is made; nothing says a charger is free or verified", async () => {
    const { app } = build();
    const convId = await newConversation(app);
    const res = await walkIn(app, convId, { stationId: S1, selectedCarId: CAR_ID });
    expect(res.status).toBe(201);
    expect(res.body.data.action.walkIn.chargers).toEqual({ total: 1, recordedFree: 0, compatible: 1, recordedFreeCompatible: 0 });
    expect(res.body.data.action.warnings).toEqual(["EV Spot has no free charger that fits your car recorded right now. You can still ask: the owner decides."]);
    expect(JSON.stringify(res.body.data.action)).not.toMatch(/verified (free|available)|guarantee|definitely/i);
  });

  it("both warnings together when both are true", async () => {
    const both = vi.fn(async (_c: unknown, ids: string[]) => {
      const base = (await import("../../test/fakes.js")).availabilityFor(ids);
      return { ...base, stations: base.stations.map((s) => ({ ...s, ownerReportedStatus: "offline" as const, chargers: s.chargers.map((c) => ({ ...c, recordedOccupancy: "in_use" as const })) })) };
    });
    const { app } = build({ over: { chargerAvailability: both } });
    const convId = await newConversation(app);
    const res = await walkIn(app, convId);
    expect(res.status).toBe(201);
    expect(res.body.data.action.warnings).toHaveLength(2);
    expect(res.body.data.action.warnings[0]).toMatch(/reports this station as offline/);
  });
});

describe("one live action per conversation, across both kinds", () => {
  it("a walk-in proposal supersedes a proposed booking, and a booking proposal supersedes a proposed walk-in", async () => {
    const { app } = build();
    const convId = await newConversation(app);
    const b = (await bookingProposal(app, convId)).body.data.action;
    const w = (await walkIn(app, convId)).body.data.action;
    const b2 = (await bookingProposal(app, convId)).body.data.action;
    expect(b.status).toBe("proposed");
    expect((await stored(convId)).map((x) => [x.kind, x.status])).toEqual([
      ["booking", "superseded"],
      ["walk_in", "superseded"],
      ["booking", "proposed"],
    ]);
    expect([String((await stored(convId))[1]!._id), b2.id]).not.toContain(b.id);
    expect(await PendingAction.countDocuments({ conversationId: convId, live: true })).toBe(1);
    expect(w.kind).toBe("walk_in");
  });

  it("a new walk-in proposal supersedes the previous one: a new id and hash for another station, the old params untouched", async () => {
    const { app } = build();
    const convId = await newConversation(app);
    const first = (await walkIn(app, convId, { stationId: S3, selectedCarId: CAR_ID })).body.data.action;
    const second = (await walkIn(app, convId, { stationId: S2, selectedCarId: CAR_ID })).body.data.action;
    expect(second.id).not.toBe(first.id);
    expect(second.paramsHash).not.toBe(first.paramsHash);
    const docs = await stored(convId);
    expect(docs.map((x) => x.status)).toEqual(["superseded", "proposed"]);
    expect(docs[0]!.params).toEqual({ stationId: S3, carId: CAR_ID });
    expect(docs[0]!.paramsHash).toBe(first.paramsHash);
  });

  it("the same request again is a fresh proposal (new id, same hash) that supersedes the old one", async () => {
    const { app } = build();
    const convId = await newConversation(app);
    const a = (await walkIn(app, convId)).body.data.action;
    const b = (await walkIn(app, convId)).body.data.action;
    expect(b.id).not.toBe(a.id);
    expect(b.paramsHash).toBe(a.paramsHash);
    expect((await stored(convId)).map((x) => x.status)).toEqual(["superseded", "proposed"]);
  });

  it("a proposal that can't be made leaves the current proposal (of either kind) untouched", async () => {
    const { app } = build();
    const convId = await newConversation(app);
    const a = (await bookingProposal(app, convId)).body.data.action;
    expect((await walkIn(app, convId, { stationId: "64b0000000000000000000ff", selectedCarId: CAR_ID })).status).toBe(404);
    expect((await stored(convId)).map((x) => [String(x._id), x.kind, x.status])).toEqual([[a.id, "booking", "proposed"]]);
  });

  it.each(["booking", "walk_in"] as const)("never replaces a %s that is approving or whose outcome is unknown (409 ACTION_IN_PROGRESS), and EV Spot is not even asked", async (kind) => {
    for (const state of ["approving", "outcome_unknown"] as const) {
      const { app, mocks } = build();
      const convId = await newConversation(app);
      const made = kind === "booking" ? (await bookingProposal(app, convId)).body.data.action : (await walkIn(app, convId)).body.data.action;
      const hash =
        kind === "booking"
          ? parseBookingParams({ stationId: S1, carId: CAR_ID, chargerIndex: 0, startsAt: "2026-12-11T09:30:00.000Z", slotDate: "2026-12-11", socCurrent: 20, socTarget: 80 }).paramsHash
          : HASH;
      await actions.claim(DRIVER_ID, convId, made.id, hash, "r-held", new Date(), 60_000);
      if (state === "outcome_unknown") await actions.finish(DRIVER_ID, made.id, "r-held", "outcome_unknown", { failure: { stage: "after_unknown", code: "TIMEOUT" } });
      mocks.listCars.mockClear();
      mocks.listWalkIns.mockClear();
      const res = await walkIn(app, convId, { stationId: S2, selectedCarId: CAR_ID });
      expect([res.status, res.body.code]).toEqual([409, "ACTION_IN_PROGRESS"]);
      expect(mocks.listCars).not.toHaveBeenCalled();
      expect(mocks.listWalkIns).not.toHaveBeenCalled();
      expect((await stored(convId)).map((x) => [x.kind, x.status])).toEqual([[kind, state]]);
    }
  });

  it("a lost approval (its lease ended) counts as unknown: it is not replaced either", async () => {
    const { app } = build();
    const convId = await newConversation(app);
    const made = (await walkIn(app, convId)).body.data.action;
    const t = new Date(Date.now() - 120_000);
    await actions.claim(DRIVER_ID, convId, made.id, HASH, "r-dead", t, 1000);
    const res = await walkIn(app, convId, { stationId: S2, selectedCarId: CAR_ID });
    expect([res.status, res.body.code]).toEqual([409, "ACTION_IN_PROGRESS"]);
    expect((await stored(convId)).map((x) => x.status)).toEqual(["outcome_unknown"]);
  });

  it("a proposal past its deadline expires, and a new one (of either kind) can be made", async () => {
    const { app } = build();
    const convId = await newConversation(app);
    const a = (await walkIn(app, convId)).body.data.action;
    await PendingAction.updateOne({ _id: a.id }, { expiresAt: new Date(Date.now() - 1000) });
    expect((await walkIn(app, convId)).status).toBe(201);
    expect((await stored(convId)).map((x) => x.status)).toEqual(["expired", "proposed"]);
  });

  it("many proposals at once in one conversation, of both kinds: at most one live proposal results, the rest are told to wait", async () => {
    const { app } = build();
    const convId = await newConversation(app);
    const results = await Promise.all(Array.from({ length: 12 }, (_, i) => (i % 2 ? walkIn(app, convId) : bookingProposal(app, convId))));
    expect(results.filter((r) => r.status === 201).length).toBeGreaterThanOrEqual(1);
    for (const r of results.filter((x) => x.status !== 201)) expect(r.body.code).toBe("CONVERSATION_BUSY");
    expect(await PendingAction.countDocuments({ conversationId: convId, live: true })).toBe(1);
  });
});

describe("deletion, retention and the proposals' limit", () => {
  it("racing a deletion: a deleted conversation is never left with a claimable walk-in proposal", async () => {
    const { app } = build();
    for (let round = 0; round < 8; round++) {
      const convId = await newConversation(app);
      const [proposed, deleted] = await Promise.all([walkIn(app, convId), request(app).delete(`/conversations/${convId}`).set(as(DRIVER_ID))]);
      expect([201, 404, 409]).toContain(proposed.status);
      expect([204, 409]).toContain(deleted.status);
      if (deleted.status === 204) {
        expect(await Conversation.countDocuments({ _id: convId })).toBe(0);
        expect(await PendingAction.countDocuments({ conversationId: convId, status: "proposed" })).toBe(0);
      }
    }
  });

  it("a conversation deleted while EV Spot is being read: the proposal is cancelled, never claimable (404)", async () => {
    let convId = "";
    const deleting = vi.fn(async () => {
      await Conversation.deleteOne({ _id: convId });
      return [car];
    });
    const { app } = build({ over: { listCars: deleting } });
    convId = await newConversation(app);
    const res = await walkIn(app, convId);
    expect(res.status).toBe(404);
    expect(await PendingAction.countDocuments({ conversationId: convId, status: "proposed" })).toBe(0);
  });

  it("deleting the conversation cancels the walk-in proposal, which can then never be claimed", async () => {
    const { app } = build();
    const convId = await newConversation(app);
    const a = (await walkIn(app, convId)).body.data.action;
    expect((await request(app).delete(`/conversations/${convId}`).set(as(DRIVER_ID))).status).toBe(204);
    expect((await actions.claim(DRIVER_ID, convId, a.id, HASH, "r1", new Date(), 60_000)).kind).toBe("not_claimable");
    expect(await PendingAction.countDocuments({ conversationId: convId })).toBe(0);
  });

  it("proposals of both kinds share one per-driver limit of about 20 a minute", async () => {
    const { app } = build({ rateLimits: true });
    const convId = await newConversation(app);
    const statuses: number[] = [];
    for (let i = 0; i < 21; i++) statuses.push((i % 2 ? await bookingProposal(app, convId) : await walkIn(app, convId)).status);
    expect(statuses.slice(0, 20).every((s) => s === 201)).toBe(true);
    expect(statuses[20]).toBe(429);
  });
});

/** What the service keeps for itself: none of it is sent to the web app. */
const INTERNAL = ["claim", "claimedAt", "leaseUntil", "history", "driverId", "conversationId", "retainUntil", "requestId", "live", "params", "display", "_id", "__v", "updatedAt"];
const get = (app: App, convId: string, id = DRIVER_ID) => request(app).get(`/conversations/${convId}`).set(as(id));
type Listed = { id: string; kind: string; status: string };

describe("GET /conversations/:id with walk-in actions (Phase 6c)", () => {
  it("a conversation with a live walk-in proposal returns it: its kind, status, deadline, hash and review facts, exactly as the proposal answered", async () => {
    const { app } = build();
    const convId = await newConversation(app);
    const made = (await walkIn(app, convId)).body.data.action;
    const res = await get(app, convId);
    expect(res.status).toBe(200);
    expect(res.body.data.actions).toHaveLength(1);
    const a = res.body.data.actions[0];
    expect(a).toEqual(made);
    expect(a).toMatchObject({ kind: "walk_in", status: "proposed", paramsHash: HASH, walkIn: { stationId: S3, carId: CAR_ID, stationName: "Fort Kochi Fast" } });
    expect(Date.parse(a.expiresAt) - Date.parse(a.createdAt)).toBeGreaterThanOrEqual(299_000);
    expect(res.body.data.conversation.id).toBe(convId);
    expect(Array.isArray(res.body.data.messages)).toBe(true);
  });

  it("a conversation with a booking proposal is unchanged (regression): the same action the proposal returned, with the booking's own keys", async () => {
    const { app } = build();
    const convId = await newConversation(app);
    const made = (await bookingProposal(app, convId)).body.data.action;
    const a = (await get(app, convId)).body.data.actions[0];
    expect(a).toEqual(made);
    expect(a.kind).toBe("booking");
    expect(Object.keys(a).sort()).toEqual(["booking", "createdAt", "expiresAt", "id", "kind", "notice", "paramsHash", "status", "wallet"]);
    expect(a.booking).toMatchObject({ stationId: S1, chargerIndex: 0, socCurrent: 20, socTarget: 80, bookingFeePaise: 3000 });
  });

  it("a conversation with no actions has an empty list, as before", async () => {
    const { app } = build();
    const res = await get(app, await newConversation(app));
    expect([res.status, res.body.data.actions]).toEqual([200, []]);
  });

  it("history and the live action together, newest first: kinds interleaved in the order they were made, the live one at the top", async () => {
    const { app } = build();
    const convId = await newConversation(app);
    const b1 = (await bookingProposal(app, convId)).body.data.action;
    await request(app).post(`/conversations/${convId}/actions/${b1.id}/reject`).set(as(DRIVER_ID)).send({});
    const w1 = (await walkIn(app, convId)).body.data.action;
    const w2 = (await walkIn(app, convId, { stationId: S2, selectedCarId: CAR_ID })).body.data.action; // supersedes w1
    const b2 = (await bookingProposal(app, convId)).body.data.action; // supersedes w2
    const listed: Listed[] = (await get(app, convId)).body.data.actions;
    expect(listed.map((a) => [a.id, a.kind, a.status])).toEqual([
      [b2.id, "booking", "proposed"],
      [w2.id, "walk_in", "superseded"],
      [w1.id, "walk_in", "superseded"],
      [b1.id, "booking", "rejected"],
    ]);
    // The live one is first, and it is the only one with a live status.
    expect(listed.filter((a) => ["proposed", "approving", "outcome_unknown"].includes(a.status)).map((a) => a.id)).toEqual([b2.id]);
  });

  it("shows at most the 5 latest actions, whichever their kinds", async () => {
    const { app } = build();
    const convId = await newConversation(app);
    const ids: string[] = [];
    for (let i = 0; i < 7; i++) ids.push((i % 2 ? await bookingProposal(app, convId) : await walkIn(app, convId)).body.data.action.id);
    const listed: Listed[] = (await get(app, convId)).body.data.actions;
    expect(listed.map((a) => a.id)).toEqual(ids.slice(2).reverse());
    expect(listed.map((a) => a.kind)).toEqual(["walk_in", "booking", "walk_in", "booking", "walk_in"]);
  });

  it("another driver cannot read the conversation (404), and their own conversation shows nothing of this driver's actions", async () => {
    const { app } = build();
    const convId = await newConversation(app);
    const made = (await walkIn(app, convId)).body.data.action;
    const denied = await get(app, convId, OTHER_DRIVER_ID);
    expect([denied.status, denied.body.code]).toEqual([404, "NOT_FOUND"]);
    expect(JSON.stringify(denied.body)).not.toContain(made.id);
    expect(JSON.stringify(denied.body)).not.toContain(HASH);
    const theirs = await newConversation(app, OTHER_DRIVER_ID);
    const own = await get(app, theirs, OTHER_DRIVER_ID);
    expect([own.status, own.body.data.actions]).toEqual([200, []]);
    expect(await PendingAction.findById(made.id).lean()).toMatchObject({ status: "proposed" }); // untouched by the attempt
  });

  it("a walk-in proposal past its deadline is read as expired (and recorded so), no longer live, and a new proposal can then be made", async () => {
    const { app } = build();
    const convId = await newConversation(app);
    const made = (await walkIn(app, convId)).body.data.action;
    await PendingAction.updateOne({ _id: made.id }, { expiresAt: new Date(Date.now() - 1000) });
    const a = (await get(app, convId)).body.data.actions[0];
    expect([a.id, a.kind, a.status]).toEqual([made.id, "walk_in", "expired"]);
    expect(await PendingAction.findById(made.id).lean()).toMatchObject({ status: "expired" });
    expect((await PendingAction.findById(made.id).lean())!.live).toBeUndefined();
    expect((await walkIn(app, convId)).status).toBe(201);
    expect((await get(app, convId)).body.data.actions.map((x: Listed) => x.status)).toEqual(["proposed", "expired"]);
  });

  it("a walk-in whose approval's claim was lost is read as outcome_unknown, and is not reconciled with any EV Spot call", async () => {
    const { app, mocks } = build();
    const convId = await newConversation(app);
    const made = (await walkIn(app, convId)).body.data.action;
    await actions.claim(DRIVER_ID, convId, made.id, HASH, "r-dead", new Date(Date.now() - 120_000), 1000);
    for (let i = 0; i < 2; i++) {
      const a = (await get(app, convId)).body.data.actions[0];
      expect([a.kind, a.status]).toEqual(["walk_in", "outcome_unknown"]);
    }
    expect(mocks.listBookings.mock.calls.length + mocks.closeBookingRequest.mock.calls.length + writesToEvSpot(mocks)).toBe(0);
  });

  it("nothing internal leaks: only the documented keys are sent, for either kind, in every state", async () => {
    const { app } = build();
    const convId = await newConversation(app);
    const b = (await bookingProposal(app, convId)).body.data.action;
    const bookingHash = parseBookingParams({ stationId: S1, carId: CAR_ID, chargerIndex: 0, startsAt: "2026-12-11T09:30:00.000Z", slotDate: "2026-12-11", socCurrent: 20, socTarget: 80 }).paramsHash;
    await actions.claim(DRIVER_ID, convId, b.id, bookingHash, "r-secret-request-id", new Date(), 60_000);
    await actions.finish(DRIVER_ID, b.id, "r-secret-request-id", "outcome_unknown", { failure: { stage: "after_unknown", code: "TIMEOUT" } });
    await actions.resolveUnknown(DRIVER_ID, b.id, "failed_before_create", { failure: { stage: "after_unknown", code: "NOT_CREATED" } });
    const w = (await walkIn(app, convId)).body.data.action;
    await actions.claim(DRIVER_ID, convId, w.id, HASH, "r-secret-walkin-id", new Date(Date.now() - 120_000), 1000);

    const res = await get(app, convId);
    const listed = res.body.data.actions as Record<string, unknown>[];
    expect(listed.map((a) => [a.kind, a.status])).toEqual([
      ["walk_in", "outcome_unknown"],
      ["booking", "failed_before_create"],
    ]);
    for (const a of listed) for (const key of INTERNAL) expect(a, key).not.toHaveProperty(key);
    // The walk-in card: exactly these keys, and its review facts exactly these.
    expect(Object.keys(listed[0]!).sort()).toEqual(["availabilityNotice", "createdAt", "expiresAt", "id", "kind", "notice", "paramsHash", "status", "walkIn", "warnings"]);
    expect(Object.keys((listed[0] as { walkIn: object }).walkIn).sort()).toEqual([
      "carConnectorType",
      "carId",
      "carLabel",
      "chargers",
      "checkedAt",
      "compatibleChargers",
      "ownerReportedStatus",
      "stationId",
      "stationName",
      "tariffPaisePerKwh",
    ]);
    // Nothing the service keeps for itself, in any key or value anywhere in the answer.
    const text = JSON.stringify(res.body);
    for (const secret of ["r-secret-request-id", "r-secret-walkin-id", "leaseUntil", "claimedAt", "retainUntil", "driverId", "conversationId", DRIVER_ID]) expect(text, secret).not.toContain(secret);
  });
});
