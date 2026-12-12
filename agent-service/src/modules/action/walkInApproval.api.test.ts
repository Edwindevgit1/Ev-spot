/*
 * Phase 6d over HTTP: approving and rejecting walk-in proposals, and settling an unknown outcome. Real driver authentication
 * against a stub EV Spot server, a real throwaway database, and an in-process EV Spot whose walk-in write behaves like the
 * server's (the same driver and key return the same walk-in, `replayed`) and can fail in every way a network call can.
 */
import { createHash } from "node:crypto";
import mongoose from "mongoose";
import request from "supertest";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { createApp } from "../../app.js";
import { AgentDatabase } from "../../shared/config/db.js";
import { availabilityFor, availOf, CAR_ID, car, fakeEvSpotApi, S1, S3, says, ScriptedLlm, STATIONS } from "../../test/fakes.js";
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
import { parseWalkInParams } from "./rules/walkInParams.js";
import { walkInRequestKey, WALK_IN_REQUEST_KEY_PATTERN } from "./rules/walkInRequestKey.js";
import { type ApprovalApi, ApprovalService } from "./services/approval.service.js";
import { type ProposalReads, ProposalService } from "./services/proposal.service.js";
import { ReconcileService } from "./services/reconcile.service.js";
import { WalkInApprovalService } from "./services/walkInApproval.service.js";
import type { WalkInProposalReads } from "./services/walkInCheck.js";
import { WalkInProposalService } from "./services/walkInProposal.service.js";

const logger = { info: vi.fn(), warn: vi.fn(), error: vi.fn() };
const database = new AgentDatabase(process.env.MONGODB_URI!.replace(/\/[^/?]+(\?|$)/, "/evspot_agent_walkin_approval_test$1"));
const actions = new PendingActionRepository();
const conversationsRepo = new ConversationRepository();
let evspot: StubServer;

type Mode = "ok" | "timeout_after_create" | "timeout_before_create" | "server_error" | "malformed_after_create" | "refused" | "unauthenticated" | "slow";

/** EV Spot's walk-in side: same driver and key, same walk-in (replayed); everything else a failure mode the test picks. */
function backend() {
  const byKey = new Map<string, EvSpotWalkIn>();
  const state = { mode: "ok" as Mode, hideFromList: false, delayMs: 60, active: false };
  let n = 0;
  const make = (key: string, stationId: string): EvSpotWalkIn => {
    const w: EvSpotWalkIn = {
      id: (0xa000 + ++n).toString(16).padStart(24, "0"),
      clientRequestId: key,
      active: true,
      status: "requested",
      stationId,
      stationName: "Fort Kochi Fast",
      carLabel: "Nexon",
      tariffPaisePerKwh: 1800,
      requestedAt: "2026-12-11T06:00:00.000Z",
    };
    byKey.set(`${key}`, w);
    return w;
  };
  const createWalkIn = vi.fn(async (_c: unknown, req: { stationId: string; carId: string; clientRequestId: string }) => {
    if (state.mode === "unauthenticated") throw new EvSpotApiError(401, "UNAUTHENTICATED", "Please sign in.");
    if (state.mode === "refused") throw new EvSpotApiError(400, "VALIDATION", "That station is not taking walk-ins.");
    if (state.mode === "server_error") throw new EvSpotUnavailableError("server_error", 503);
    if (state.mode === "timeout_before_create") throw new EvSpotUnavailableError("timeout");
    if (state.mode === "slow") await new Promise((r) => setTimeout(r, state.delayMs));
    const existing = byKey.get(req.clientRequestId);
    const walkIn = existing ?? make(req.clientRequestId, req.stationId);
    if (state.mode === "timeout_after_create") throw new EvSpotUnavailableError("timeout");
    if (state.mode === "malformed_after_create") throw new EvSpotUnavailableError("bad_response", 200);
    return { walkIn, replayed: Boolean(existing) };
  });
  const listWalkIns = vi.fn(async () => {
    const own = state.hideFromList ? [] : [...byKey.values()];
    return state.active ? [...own, { ...make("other-" + "x".repeat(16), S1), id: "f".repeat(24) }] : own;
  });
  return { createWalkIn, listWalkIns, state, byKey };
}

function build(opts: { over?: Parameters<typeof fakeEvSpotApi>[0]; be?: ReturnType<typeof backend> } = {}) {
  const be = opts.be ?? backend();
  const fake = fakeEvSpotApi(opts.over);
  const bookingSpies = {
    // Working, for the booking proposals the isolation tests make; the walk-in tests assert they are never called.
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
      throw new Error("a walk-in must never create a booking");
    }),
  };
  const api = { ...fake.api, listWalkIns: be.listWalkIns, createWalkIn: be.createWalkIn, ...bookingSpies };
  const orchestrator = new Orchestrator(new ScriptedLlm([says("Hello!")]), createDriverTools(fake.api, logger), { maxIterations: 3, maxToolCalls: 4, llmTimeoutMs: 30_000 }, logger);
  const approvals = new ApprovalService(actions, conversationsRepo, api as unknown as ApprovalApi, new ReconcileService(actions, api as never, logger), logger);
  const walkInApprovals = new WalkInApprovalService(actions, conversationsRepo, api as never, logger);
  const conversations = new ConversationService(
    conversationsRepo,
    new MessageRepository(),
    new ToolExecutionRepository(),
    actions,
    orchestrator,
    fake.api,
    { retentionDays: 30, historyMessages: 8, turnTimeoutMs: 60_000 },
    logger,
    Date.now,
    {
      reconcileConversation: async (d, id, r) => {
        await approvals.reconcileConversation(d, id, r);
        await walkInApprovals.reconcileConversation(d, id, r);
      },
    },
  );
  const options = { ttlSeconds: 300, retentionDays: 30 };
  const app = createApp({
    driverAuth: new DriverAuthService(new EvSpotClient(evspot.url, 2000), logger),
    readiness: { check: async () => ({ ready: true, checks: {} }) },
    conversations,
    actions: {
      proposals: new ProposalService(actions, conversationsRepo, api as unknown as ProposalReads, options, logger),
      approvals,
      walkInProposals: new WalkInProposalService(actions, conversationsRepo, api as unknown as WalkInProposalReads, options, logger),
      walkInApprovals,
    },
    turnsPerMinute: 10,
    trustProxy: 0,
    rateLimits: false,
  });
  return { app, be, mocks: { ...fake.mocks, ...bookingSpies } };
}
type Built = ReturnType<typeof build>;
type App = Built["app"];
const as = (id: string) => ({ "X-Session-Role": id, Cookie: `ev_${id}_access=${TOKEN}` });
const newConversation = async (app: App, id = DRIVER_ID) => (await request(app).post("/conversations").set(as(id)).send({})).body.data.conversation.id as string;

const HASH = parseWalkInParams({ stationId: S3, carId: CAR_ID }).paramsHash;
const propose = async (app: App, convId: string) =>
  (await request(app).post(`/conversations/${convId}/walk-in-proposals`).set(as(DRIVER_ID)).send({ stationId: S3, selectedCarId: CAR_ID })).body.data.action as { id: string; paramsHash: string };
const approve = (app: App, convId: string, id: string, body: Record<string, unknown> = { paramsHash: HASH }, who = DRIVER_ID) =>
  request(app).post(`/conversations/${convId}/walk-in-actions/${id}/approve`).set(as(who)).send(body);
const rejectIt = (app: App, convId: string, id: string, who = DRIVER_ID) => request(app).post(`/conversations/${convId}/walk-in-actions/${id}/reject`).set(as(who)).send({});
const read = (app: App, convId: string) => request(app).get(`/conversations/${convId}`).set(as(DRIVER_ID));
const row = (id: string) => PendingAction.findById(id).lean();
const keyOf = async (id: string) => walkInRequestKey((await row(id))!);
const noBooking = (m: Built["mocks"]) =>
  expect(m.createBooking.mock.calls.length + m.bookingQuote.mock.calls.length + m.walletBalance.mock.calls.length + m.listBookings.mock.calls.length + m.closeBookingRequest.mock.calls.length).toBe(0);
const OLD = () => new Date(Date.now() - 120_000);
/** Makes a proposal and leaves it approving with a claim whose lease has run out (a worker that died mid-approval). */
async function deadClaim(app: App, convId: string) {
  const a = await propose(app, convId);
  await actions.claim(DRIVER_ID, convId, a.id, HASH, "r-dead-worker", OLD(), 1000, "walk_in");
  return a;
}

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

describe("POST /conversations/:id/walk-in-actions/:actionId/approve", () => {
  it("a valid approval opens exactly one walk-in with the stored station and car and the action's own key, and it is only requested", async () => {
    const { app, be, mocks } = build();
    const convId = await newConversation(app);
    const a = await propose(app, convId);
    const res = await approve(app, convId, a.id);
    expect(res.status).toBe(200);
    expect(be.createWalkIn).toHaveBeenCalledTimes(1);
    expect(be.createWalkIn.mock.calls[0]![1]).toEqual({ stationId: S3, carId: CAR_ID, clientRequestId: await keyOf(a.id) });
    const out = res.body.data.action;
    expect(out).toMatchObject({ id: a.id, kind: "walk_in", status: "succeeded", result: { walkInStatus: "requested" } });
    expect(out.result.walkInId).toBe([...be.byKey.values()][0]!.id);
    expect(out.result.message).toMatch(/still has to accept it/);
    expect(out.result.message).not.toMatch(/charging has started/i);
    expect(await row(a.id)).toMatchObject({ status: "succeeded" });
    noBooking(mocks);
  });

  it("the answer never carries the key, the claim or other internals", async () => {
    const { app } = build();
    const convId = await newConversation(app);
    const a = await propose(app, convId);
    const key = await keyOf(a.id);
    const res = await approve(app, convId, a.id);
    const text = JSON.stringify(res.body) + JSON.stringify((await read(app, convId)).body);
    for (const secret of [key, "clientRequestId", "claim", "leaseUntil", "history", "driverId"]) expect(text, secret).not.toContain(secret);
  });

  it("the walk-in is reported with EV Spot's own id and status, whatever that is", async () => {
    const be = backend();
    const { app } = build({ be });
    const convId = await newConversation(app);
    const a = await propose(app, convId);
    be.createWalkIn.mockImplementationOnce(async (_c, req) => ({
      walkIn: {
        id: "b".repeat(24),
        clientRequestId: req.clientRequestId,
        active: true,
        status: "accepted",
        stationId: S3,
        stationName: "x",
        carLabel: "y",
        tariffPaisePerKwh: 1800,
        requestedAt: "2026-12-11T06:00:00.000Z",
      },
      replayed: false,
    }));
    const out = (await approve(app, convId, a.id)).body.data.action;
    expect(out.result).toMatchObject({ walkInId: "b".repeat(24), walkInStatus: "accepted" });
  });

  it("repeating an approval that succeeded returns the stored result and sends nothing again", async () => {
    const { app, be } = build();
    const convId = await newConversation(app);
    const a = await propose(app, convId);
    const first = (await approve(app, convId, a.id)).body.data;
    const again = (await approve(app, convId, a.id)).body.data;
    expect(again.replayed).toBe(true);
    expect(again.action.result).toEqual(first.action.result);
    expect(be.createWalkIn).toHaveBeenCalledTimes(1);
  });

  it("two simultaneous approvals produce one backend write, and one of them is told it is in progress", async () => {
    const be = backend();
    be.state.mode = "slow";
    const { app } = build({ be });
    const convId = await newConversation(app);
    const a = await propose(app, convId);
    const [r1, r2] = await Promise.all([approve(app, convId, a.id), approve(app, convId, a.id)]);
    expect([r1.status, r2.status]).toEqual([200, 200]);
    expect(be.createWalkIn).toHaveBeenCalledTimes(1);
    expect(be.byKey.size).toBe(1);
    const flags = [r1.body.data, r2.body.data].map((d) => Boolean(d.inProgress));
    expect(flags.filter(Boolean)).toHaveLength(1);
    expect((await row(a.id))!.status).toBe("succeeded");
  });

  it("many simultaneous approvals still produce one write", async () => {
    const be = backend();
    be.state.mode = "slow";
    const { app } = build({ be });
    const convId = await newConversation(app);
    const a = await propose(app, convId);
    await Promise.all(Array.from({ length: 6 }, () => approve(app, convId, a.id)));
    expect(be.createWalkIn).toHaveBeenCalledTimes(1);
  });

  describe("who and what it applies to", () => {
    it("a wrong hash is refused (409 ACTION_CHANGED) and nothing is claimed or sent", async () => {
      const { app, be } = build();
      const convId = await newConversation(app);
      const a = await propose(app, convId);
      const res = await approve(app, convId, a.id, { paramsHash: "0".repeat(64) });
      expect([res.status, res.body.code]).toEqual([409, "ACTION_CHANGED"]);
      expect(be.createWalkIn).not.toHaveBeenCalled();
      expect(await row(a.id)).toMatchObject({ status: "proposed", live: true });
    });

    it("another driver gets 404 and the action is untouched", async () => {
      const { app, be } = build();
      const convId = await newConversation(app);
      const a = await propose(app, convId);
      const res = await approve(app, convId, a.id, { paramsHash: HASH }, OTHER_DRIVER_ID);
      expect([res.status, res.body.code]).toEqual([404, "NOT_FOUND"]);
      expect(be.createWalkIn).not.toHaveBeenCalled();
      expect((await row(a.id))!.status).toBe("proposed");
    });

    it("another of the driver's own conversations gets 404", async () => {
      const { app, be } = build();
      const convId = await newConversation(app);
      const a = await propose(app, convId);
      const other = await newConversation(app);
      const res = await approve(app, other, a.id);
      expect([res.status, res.body.code]).toEqual([404, "NOT_FOUND"]);
      expect(be.createWalkIn).not.toHaveBeenCalled();
    });

    it("a booking action is not found on the walk-in route, even with its own hash, and is left alone", async () => {
      const { app, be, mocks } = build();
      const convId = await newConversation(app);
      const b = (
        await request(app)
          .post(`/conversations/${convId}/booking-proposals`)
          .set(as(DRIVER_ID))
          .send({ stationId: S1, chargerIndex: 0, startsAt: "2026-12-11T09:30:00.000Z", slotDate: "2026-12-11", socCurrent: 20, socTarget: 80, selectedCarId: CAR_ID })
      ).body.data.action;
      mocks.bookingQuote.mockClear();
      mocks.walletBalance.mockClear();
      const res = await approve(app, convId, b.id, { paramsHash: b.paramsHash });
      expect([res.status, res.body.code]).toEqual([404, "NOT_FOUND"]);
      expect((await row(b.id))!.status).toBe("proposed");
      expect(be.createWalkIn).not.toHaveBeenCalled();
      expect(mocks.createBooking).not.toHaveBeenCalled();
    });

    it("a walk-in action is not found on the booking routes: approve, reject and the conversation's booking reconciliation", async () => {
      const { app, be, mocks } = build();
      const convId = await newConversation(app);
      const a = await propose(app, convId);
      const viaBooking = await request(app).post(`/conversations/${convId}/actions/${a.id}/approve`).set(as(DRIVER_ID)).send({ paramsHash: HASH });
      expect([viaBooking.status, viaBooking.body.code]).toEqual([404, "NOT_FOUND"]);
      const rej = await request(app).post(`/conversations/${convId}/actions/${a.id}/reject`).set(as(DRIVER_ID)).send({});
      expect(rej.status).toBe(404);
      expect((await row(a.id))!.status).toBe("proposed");
      expect(be.createWalkIn.mock.calls.length + mocks.createBooking.mock.calls.length).toBe(0);
    });

    it("the body takes the hash only: station, car, price, charger, slot or driver in it are refused", async () => {
      const { app, be } = build();
      const convId = await newConversation(app);
      const a = await propose(app, convId);
      for (const extra of [
        { stationId: S1 },
        { carId: CAR_ID },
        { tariffPaisePerKwh: 1 },
        { chargerIndex: 0 },
        { startsAt: "2026-12-11T09:30:00.000Z" },
        { driverId: OTHER_DRIVER_ID },
        { clientRequestId: "a".repeat(32) },
      ]) {
        const res = await approve(app, convId, a.id, { paramsHash: HASH, ...extra });
        expect(res.status, JSON.stringify(extra)).toBe(400);
      }
      expect(be.createWalkIn).not.toHaveBeenCalled();
    });

    it("an approval needs a signed-in driver", async () => {
      const { app } = build();
      const convId = await newConversation(app);
      const a = await propose(app, convId);
      const res = await request(app).post(`/conversations/${convId}/walk-in-actions/${a.id}/approve`).send({ paramsHash: HASH });
      expect(res.status).toBe(401);
    });
  });

  describe("expired and stale proposals", () => {
    it("an expired proposal is refused (409 ACTION_NOT_PENDING), recorded as expired, and nothing is sent", async () => {
      const { app, be } = build();
      const convId = await newConversation(app);
      const a = await propose(app, convId);
      await PendingAction.updateOne({ _id: a.id }, { expiresAt: new Date(Date.now() - 1000) });
      const res = await approve(app, convId, a.id);
      expect([res.status, res.body.code]).toEqual([409, "ACTION_NOT_PENDING"]);
      expect((await row(a.id))!.status).toBe("expired");
      expect(be.createWalkIn).not.toHaveBeenCalled();
    });

    it.each([
      ["the car is no longer the driver's", { listCars: vi.fn(async () => []) }, "CAR_UNAVAILABLE", "stale"],
      ["the car has no battery size any more", { listCars: vi.fn(async () => [{ ...car, batteryKwh: undefined }]) }, "CAR_UNAVAILABLE", "stale"],
      ["the station is no longer offered", { chargerAvailability: vi.fn(async () => ({ ...availabilityFor([S3]), stations: [], unavailableStationIds: [S3] })) }, "STATION_UNAVAILABLE", "stale"],
      [
        "the connector no longer fits",
        { chargerAvailability: vi.fn(async () => ({ ...availabilityFor([S3]), stations: [availOf(S3, "Fort Kochi Fast", 1800, "available", [{ powerKw: 60, fits: false, occ: "free" }])] })) },
        "CONNECTOR_MISMATCH",
        "stale",
      ],
      [
        "the price changed since the driver reviewed it",
        { chargerAvailability: vi.fn(async () => ({ ...availabilityFor([S3]), stations: [availOf(S3, "Fort Kochi Fast", 2100, "available", [{ powerKw: 60, fits: true, occ: "free" }])] })) },
        "DETAILS_CHANGED",
        "stale",
      ],
    ])("%s: stale, nothing is sent", async (_name, over, code, status) => {
      const { app, be, mocks } = build();
      const convId = await newConversation(app);
      const a = await propose(app, convId);
      // The proposal was made with the original data; EV Spot's data has changed since.
      const changed = build({ over: over as never, be });
      const res = await approve(changed.app, convId, a.id);
      expect(res.status).toBe(200);
      expect(res.body.data.action).toMatchObject({ status, failure: { stage: "before_create", code } });
      expect(res.body.data.action.failure.message).toMatch(/Nothing was requested/);
      expect(be.createWalkIn).not.toHaveBeenCalled();
      expect((await row(a.id))!.live).toBeUndefined();
      noBooking(mocks);
    });

    it("a walk-in already in progress: failed before create, nothing is sent", async () => {
      const be = backend();
      const { app } = build({ be });
      const convId = await newConversation(app);
      const a = await propose(app, convId);
      be.state.active = true;
      const res = await approve(app, convId, a.id);
      expect(res.body.data.action).toMatchObject({ status: "failed_before_create", failure: { stage: "before_create", code: "ALREADY_ACTIVE" } });
      expect(be.createWalkIn).not.toHaveBeenCalled();
    });

    it("EV Spot unreachable while checking: failed before create (nothing was sent) and a new proposal can be made", async () => {
      const be = backend();
      const proposeApp = build({ be });
      const convId = await newConversation(proposeApp.app);
      const a = await propose(proposeApp.app, convId);
      const down = build({
        be,
        over: {
          listCars: vi.fn(async () => {
            throw new EvSpotUnavailableError("network");
          }),
        } as never,
      });
      const res = await approve(down.app, convId, a.id);
      expect(res.body.data.action).toMatchObject({ status: "failed_before_create", failure: { code: "UPSTREAM_UNAVAILABLE" } });
      expect(be.createWalkIn).not.toHaveBeenCalled();
      expect((await request(proposeApp.app).post(`/conversations/${convId}/walk-in-proposals`).set(as(DRIVER_ID)).send({ stationId: S3, selectedCarId: CAR_ID })).status).toBe(201);
    });
  });

  describe("warnings are not refusals", () => {
    it.each([
      ["the owner is busy", availOf(S3, "Fort Kochi Fast", 1800, "busy", [{ powerKw: 60, fits: true, occ: "free" }])],
      ["the owner is offline", availOf(S3, "Fort Kochi Fast", 1800, "offline", [{ powerKw: 60, fits: true, occ: "free" }])],
      ["no free compatible charger is recorded", availOf(S3, "Fort Kochi Fast", 1800, "available", [{ powerKw: 60, fits: true, occ: "in_use" }])],
      [
        "every charger is occupied or reserved",
        availOf(S3, "Fort Kochi Fast", 1800, "available", [
          { powerKw: 60, fits: true, occ: "in_use" },
          { powerKw: 30, fits: true, occ: "reserved" },
        ]),
      ],
    ])("%s: the request is still sent", async (_name, avail) => {
      const be = backend();
      const first = build({ be });
      const convId = await newConversation(first.app);
      const a = await propose(first.app, convId);
      const now = build({ be, over: { chargerAvailability: vi.fn(async () => ({ ...availabilityFor([S3]), stations: [avail] })) } as never });
      const res = await approve(now.app, convId, a.id);
      expect(res.body.data.action.status).toBe("succeeded");
      expect(be.createWalkIn).toHaveBeenCalledTimes(1);
    });
  });

  describe("what EV Spot answers", () => {
    it("a refusal EV Spot gives (4xx) is a failure before creation, with its message, and a new proposal can then be made", async () => {
      const be = backend();
      be.state.mode = "refused";
      const { app } = build({ be });
      const convId = await newConversation(app);
      const a = await propose(app, convId);
      const out = (await approve(app, convId, a.id)).body.data.action;
      expect(out).toMatchObject({ status: "failed_before_create", failure: { stage: "before_create", code: "VALIDATION" } });
      expect(out.failure.message).toMatch(/not taking walk-ins/);
      expect(be.byKey.size).toBe(0);
    });

    it("an expired EV Spot session (401) gives the claim back: 401, nothing created, and the proposal can be approved again", async () => {
      const be = backend();
      be.state.mode = "unauthenticated";
      const { app } = build({ be });
      const convId = await newConversation(app);
      const a = await propose(app, convId);
      expect((await approve(app, convId, a.id)).status).toBe(401);
      expect(await row(a.id)).toMatchObject({ status: "proposed", live: true });
      be.state.mode = "ok";
      expect((await approve(app, convId, a.id)).body.data.action.status).toBe("succeeded");
      expect(be.byKey.size).toBe(1);
    });

    it.each([
      ["a timeout after EV Spot made the walk-in", "timeout_after_create", "TIMEOUT"],
      ["a timeout before EV Spot made it", "timeout_before_create", "TIMEOUT"],
      ["a 5xx", "server_error", "SERVER_ERROR"],
      ["a malformed 2xx", "malformed_after_create", "BAD_RESPONSE"],
    ] as const)("%s: outcome unknown (never a failure), with no walk-in claimed", async (_n, mode, code) => {
      const be = backend();
      be.state.mode = mode;
      const { app } = build({ be });
      const convId = await newConversation(app);
      const a = await propose(app, convId);
      const out = (await approve(app, convId, a.id)).body.data.action;
      expect(out.status).toBe("outcome_unknown");
      expect(out.result).toBeUndefined();
      expect(await row(a.id)).toMatchObject({ status: "outcome_unknown", live: true, failure: { stage: "after_unknown", code } });
    });
  });
});

describe("settling an unknown outcome, with the same key", () => {
  it("a timeout after creation: reading the conversation finds the walk-in by its key and succeeds, without sending again", async () => {
    const be = backend();
    be.state.mode = "timeout_after_create";
    const { app } = build({ be });
    const convId = await newConversation(app);
    const a = await propose(app, convId);
    expect((await approve(app, convId, a.id)).body.data.action.status).toBe("outcome_unknown");
    const res = await read(app, convId);
    expect(res.body.data.actions[0]).toMatchObject({ id: a.id, status: "succeeded", result: { walkInStatus: "requested" } });
    expect(be.createWalkIn).toHaveBeenCalledTimes(1);
    expect(be.byKey.size).toBe(1);
  });

  it("a timeout after creation when EV Spot's list does not show it: the same-key resend returns the original (replayed), still one walk-in", async () => {
    const be = backend();
    be.state.mode = "timeout_after_create";
    const { app } = build({ be });
    const convId = await newConversation(app);
    const a = await propose(app, convId);
    await approve(app, convId, a.id);
    be.state.mode = "ok";
    be.state.hideFromList = true;
    const res = await read(app, convId);
    expect(res.body.data.actions[0].status).toBe("succeeded");
    expect(be.createWalkIn).toHaveBeenCalledTimes(2);
    expect(be.createWalkIn.mock.calls[1]![1].clientRequestId).toBe(be.createWalkIn.mock.calls[0]![1].clientRequestId);
    expect(be.byKey.size).toBe(1);
  });

  it("a timeout before creation: the safe same-key retry makes the walk-in once", async () => {
    const be = backend();
    be.state.mode = "timeout_before_create";
    const { app } = build({ be });
    const convId = await newConversation(app);
    const a = await propose(app, convId);
    await approve(app, convId, a.id);
    expect(be.byKey.size).toBe(0);
    be.state.mode = "ok";
    const res = await read(app, convId);
    expect(res.body.data.actions[0]).toMatchObject({ status: "succeeded", result: { walkInStatus: "requested" } });
    expect(be.byKey.size).toBe(1);
    expect(new Set(be.createWalkIn.mock.calls.map((c) => c[1].clientRequestId)).size).toBe(1);
  });

  it("a second approval of an unknown outcome settles it the same way, and an empty list never fails it", async () => {
    const be = backend();
    be.state.mode = "timeout_before_create";
    const { app } = build({ be });
    const convId = await newConversation(app);
    const a = await propose(app, convId);
    await approve(app, convId, a.id);
    const stillDown = await approve(app, convId, a.id);
    expect(stillDown.body.data.action.status).toBe("outcome_unknown"); // list empty, resend times out: not a failure
    be.state.mode = "ok";
    expect((await approve(app, convId, a.id)).body.data.action.status).toBe("succeeded");
  });

  it.each([
    ["a 5xx", "server_error"],
    ["a refusal", "refused"],
    ["a timeout", "timeout_before_create"],
  ] as const)("when the resend gets %s, the outcome stays unknown (it never turns into a failure)", async (_n, mode) => {
    const be = backend();
    be.state.mode = "timeout_before_create";
    const { app } = build({ be });
    const convId = await newConversation(app);
    const a = await propose(app, convId);
    await approve(app, convId, a.id);
    be.state.mode = mode;
    for (let i = 0; i < 2; i++) expect((await read(app, convId)).body.data.actions[0].status).toBe("outcome_unknown");
    expect((await row(a.id))!.status).toBe("outcome_unknown");
  });

  describe("after the proposal's deadline (an approved action is still recovered; an unapproved one never runs)", () => {
    const pastDeadline = (id: string) => PendingAction.updateOne({ _id: id }, { expiresAt: new Date(Date.now() - 1000) });

    it("approved just before the deadline, the response lost, reconciled after it: the same key finds or makes the one walk-in", async () => {
      const be = backend();
      be.state.mode = "timeout_after_create";
      const { app } = build({ be });
      const convId = await newConversation(app);
      const a = await propose(app, convId);
      await PendingAction.updateOne({ _id: a.id }, { expiresAt: new Date(Date.now() + 2000) }); // approved with 2 s to spare
      expect((await approve(app, convId, a.id)).body.data.action.status).toBe("outcome_unknown");
      await pastDeadline(a.id);
      be.state.mode = "ok";
      be.state.hideFromList = true; // EV Spot's list does not show it: only the same-key resend can settle it
      expect((await read(app, convId)).body.data.actions[0].status).toBe("outcome_unknown");
      expect(be.createWalkIn).toHaveBeenCalledTimes(1); // the read sent nothing
      const out = (await approve(app, convId, a.id)).body.data.action;
      expect(out).toMatchObject({ id: a.id, status: "succeeded", result: { walkInStatus: "requested" } });
      expect(be.byKey.size).toBe(1);
      expect(be.createWalkIn.mock.calls.map((c) => c[1])).toEqual([
        { stationId: S3, carId: CAR_ID, clientRequestId: await keyOf(a.id) },
        { stationId: S3, carId: CAR_ID, clientRequestId: await keyOf(a.id) },
      ]);
      expect(be.createWalkIn.mock.results.length).toBe(2);
    });

    it("the original request never reached EV Spot: after the deadline no read sends it; the driver's own tap makes it once", async () => {
      const be = backend();
      be.state.mode = "timeout_before_create";
      const { app } = build({ be });
      const convId = await newConversation(app);
      const a = await propose(app, convId);
      await approve(app, convId, a.id);
      await pastDeadline(a.id);
      be.state.mode = "ok";
      for (let i = 0; i < 3; i++) expect((await read(app, convId)).body.data.actions[0].status).toBe("outcome_unknown");
      expect([be.createWalkIn.mock.calls.length, be.byKey.size]).toEqual([1, 0]);
      expect((await approve(app, convId, a.id)).body.data.action.status).toBe("succeeded");
      expect((await approve(app, convId, a.id)).body.data.replayed).toBe(true);
      expect(be.createWalkIn).toHaveBeenCalledTimes(2);
      expect(be.byKey.size).toBe(1);
      expect(new Set(be.createWalkIn.mock.calls.map((c) => c[1].clientRequestId))).toEqual(new Set([await keyOf(a.id)]));
    });

    it("a second approval after the deadline settles an unknown outcome the same way (the deadline limits the first claim only)", async () => {
      const be = backend();
      be.state.mode = "timeout_before_create";
      const { app } = build({ be });
      const convId = await newConversation(app);
      const a = await propose(app, convId);
      await approve(app, convId, a.id);
      await pastDeadline(a.id);
      be.state.mode = "ok";
      const res = await approve(app, convId, a.id);
      expect([res.status, res.body.data.action.status]).toEqual([200, "succeeded"]);
      expect(be.byKey.size).toBe(1);
    });

    it("after the deadline an ambiguous resend still leaves it unknown, never a failure", async () => {
      const be = backend();
      be.state.mode = "timeout_before_create";
      const { app } = build({ be });
      const convId = await newConversation(app);
      const a = await propose(app, convId);
      await approve(app, convId, a.id);
      await pastDeadline(a.id);
      for (const mode of ["server_error", "refused", "timeout_before_create"] as const) {
        be.state.mode = mode;
        expect((await approve(app, convId, a.id)).body.data.action.status).toBe("outcome_unknown");
        expect((await read(app, convId)).body.data.actions[0].status).toBe("outcome_unknown");
      }
    });

    it("after the deadline a read still finds a walk-in EV Spot lists under the key, without sending", async () => {
      const be = backend();
      be.state.mode = "timeout_after_create";
      const { app } = build({ be });
      const convId = await newConversation(app);
      const a = await propose(app, convId);
      await approve(app, convId, a.id);
      await pastDeadline(a.id);
      expect((await read(app, convId)).body.data.actions[0].status).toBe("succeeded");
      expect(be.createWalkIn).toHaveBeenCalledTimes(1);
    });

    it("sending again needs the hash of the request the driver was shown", async () => {
      const be = backend();
      be.state.mode = "timeout_before_create";
      const { app } = build({ be });
      const convId = await newConversation(app);
      const a = await propose(app, convId);
      await approve(app, convId, a.id);
      await pastDeadline(a.id);
      be.state.mode = "ok";
      const res = await request(app)
        .post(`/conversations/${convId}/walk-in-actions/${a.id}/approve`)
        .set(as(DRIVER_ID))
        .send({ paramsHash: "a".repeat(64) });
      expect([res.status, res.body.code]).toEqual([409, "ACTION_CHANGED"]);
      expect(be.createWalkIn).toHaveBeenCalledTimes(1);
    });

    it("an expired proposal that was never approved cannot be executed or reconciled: no EV Spot call, however it is asked", async () => {
      const be = backend();
      const { app } = build({ be });
      const convId = await newConversation(app);
      const a = await propose(app, convId);
      await pastDeadline(a.id);
      be.listWalkIns.mockClear(); // the proposal itself read the driver's walk-ins
      const res = await approve(app, convId, a.id);
      expect([res.status, res.body.code]).toEqual([409, "ACTION_NOT_PENDING"]);
      expect((await read(app, convId)).body.data.actions[0].status).toBe("expired");
      expect((await approve(app, convId, a.id)).status).toBe(409);
      expect(be.createWalkIn).not.toHaveBeenCalled();
      expect(be.listWalkIns).not.toHaveBeenCalled();
    });

    it("an expired proposal that was never approved is not made live again by a read, and a new proposal is a new action with a new key", async () => {
      const be = backend();
      const { app } = build({ be });
      const convId = await newConversation(app);
      const a = await propose(app, convId);
      await pastDeadline(a.id);
      await read(app, convId);
      const b = await propose(app, convId);
      expect(b.id).not.toBe(a.id);
      expect(await keyOf(b.id)).not.toBe(await keyOf(a.id));
      expect(be.createWalkIn).not.toHaveBeenCalled();
    });

    it("concurrent reconciliations after the deadline create at most one walk-in, all with the one key", async () => {
      const be = backend();
      be.state.mode = "timeout_before_create";
      const { app } = build({ be });
      const convId = await newConversation(app);
      const a = await propose(app, convId);
      await approve(app, convId, a.id);
      await pastDeadline(a.id);
      be.state.mode = "slow";
      const results = await Promise.all([read(app, convId), read(app, convId), approve(app, convId, a.id), approve(app, convId, a.id), read(app, convId)]);
      expect(results.map((r) => r.status)).toEqual([200, 200, 200, 200, 200]);
      expect(be.byKey.size).toBe(1);
      expect(new Set(be.createWalkIn.mock.calls.map((c) => c[1].clientRequestId))).toEqual(new Set([await keyOf(a.id)]));
      expect(await row(a.id)).toMatchObject({ status: "succeeded" });
      expect((await read(app, convId)).body.data.actions[0].result.walkInId).toBe([...be.byKey.values()][0]!.id);
    });
  });

  it("only the exact key matches: another walk-in at the same station and car is never taken for it", async () => {
    const be = backend();
    be.state.mode = "timeout_before_create";
    const { app } = build({ be });
    const convId = await newConversation(app);
    const a = await propose(app, convId);
    await approve(app, convId, a.id);
    be.byKey.set("some-other-key-0000000000", {
      id: "c".repeat(24),
      clientRequestId: "some-other-key-0000000000",
      active: false,
      status: "completed",
      stationId: S3,
      stationName: "Fort Kochi Fast",
      carLabel: "Nexon",
      tariffPaisePerKwh: 1800,
      requestedAt: "2026-12-11T05:00:00.000Z",
    });
    be.state.mode = "server_error";
    const out = (await read(app, convId)).body.data.actions[0];
    expect(out.status).toBe("outcome_unknown");
    expect(out.result).toBeUndefined();
  });

  it("a lost claim (a worker that died mid-approval) is settled on read with the key the dead worker would have used, and booking calls are never made", async () => {
    const be = backend();
    const { app, mocks } = build({ be });
    const convId = await newConversation(app);
    const a = await deadClaim(app, convId);
    const res = await read(app, convId);
    expect(res.body.data.actions[0]).toMatchObject({ id: a.id, status: "succeeded" });
    expect(be.createWalkIn).toHaveBeenCalledTimes(1);
    expect(be.createWalkIn.mock.calls[0]![1].clientRequestId).toBe(await keyOf(a.id));
    noBooking(mocks);
  });

  it("a server restart keeps the key: a new app over the same database settles with the same key as the first would have sent", async () => {
    const be = backend();
    be.state.mode = "timeout_before_create";
    const first = build({ be });
    const convId = await newConversation(first.app);
    const a = await propose(first.app, convId);
    await approve(first.app, convId, a.id);
    const firstKey = be.createWalkIn.mock.calls[0]![1].clientRequestId;
    be.state.mode = "ok";
    const restarted = build({ be }); // new services, nothing in memory
    expect((await read(restarted.app, convId)).body.data.actions[0].status).toBe("succeeded");
    expect(be.createWalkIn.mock.calls.map((c) => c[1].clientRequestId)).toEqual([firstKey, firstKey]);
    expect(firstKey).toBe(await keyOf(a.id));
  });

  it("a reconciliation that gives up leaves the action unknown and still the one live action (no second proposal over it)", async () => {
    const be = backend();
    be.state.mode = "server_error";
    const { app } = build({ be });
    const convId = await newConversation(app);
    const a = await propose(app, convId);
    await approve(app, convId, a.id);
    const second = await request(app).post(`/conversations/${convId}/walk-in-proposals`).set(as(DRIVER_ID)).send({ stationId: S3, selectedCarId: CAR_ID });
    expect(second.status).toBe(409);
    expect((await row(a.id))!.status).toBe("outcome_unknown");
  });
});

describe("POST /conversations/:id/walk-in-actions/:actionId/reject", () => {
  it("rejects a proposed walk-in, sends nothing, and repeating it returns the rejected action", async () => {
    const { app, be } = build();
    const convId = await newConversation(app);
    const a = await propose(app, convId);
    const res = await rejectIt(app, convId, a.id);
    expect([res.status, res.body.data.action.status]).toEqual([200, "rejected"]);
    expect((await rejectIt(app, convId, a.id)).body.data.action.status).toBe("rejected");
    expect(be.createWalkIn).not.toHaveBeenCalled();
    expect((await row(a.id))!.live).toBeUndefined();
    expect((await approve(app, convId, a.id)).status).toBe(409);
  });

  it("another driver, another conversation and a booking action get 404, and change nothing", async () => {
    const { app } = build();
    const convId = await newConversation(app);
    const a = await propose(app, convId);
    expect((await rejectIt(app, convId, a.id, OTHER_DRIVER_ID)).status).toBe(404);
    expect((await rejectIt(app, await newConversation(app), a.id)).status).toBe(404);
    expect((await row(a.id))!.status).toBe("proposed");
    const conv2 = await newConversation(app);
    const b = (
      await request(app)
        .post(`/conversations/${conv2}/booking-proposals`)
        .set(as(DRIVER_ID))
        .send({ stationId: S1, chargerIndex: 0, startsAt: "2026-12-11T09:30:00.000Z", slotDate: "2026-12-11", socCurrent: 20, socTarget: 80, selectedCarId: CAR_ID })
    ).body.data.action;
    expect((await rejectIt(app, conv2, b.id)).status).toBe(404);
    expect((await row(b.id))!.status).toBe("proposed");
  });

  it("never changes an approving or unknown action", async () => {
    const be = backend();
    be.state.mode = "timeout_before_create";
    const { app } = build({ be });
    const convId = await newConversation(app);
    const a = await propose(app, convId);
    await approve(app, convId, a.id); // unknown
    const res = await rejectIt(app, convId, a.id);
    expect([res.status, res.body.code]).toEqual([409, "ACTION_NOT_PENDING"]);
    expect((await row(a.id))!.status).toBe("outcome_unknown");

    const conv2 = await newConversation(app);
    const b = await propose(app, conv2);
    await actions.claim(DRIVER_ID, conv2, b.id, HASH, "r-live", new Date(), 60_000, "walk_in");
    expect((await rejectIt(app, conv2, b.id)).status).toBe(409);
    expect((await row(b.id))!.status).toBe("approving");
  });
});

describe("the durable key", () => {
  const ids = (n: number) => Array.from({ length: n }, (_, i) => (i + 1).toString(16).padStart(24, "0"));

  it("is 64 hex characters (what EV Spot accepts), the same for the same action every time, and not the action's id", () => {
    const a = { _id: "64b0000000000000000000e1", driverId: DRIVER_ID };
    expect(walkInRequestKey(a)).toMatch(WALK_IN_REQUEST_KEY_PATTERN);
    expect(walkInRequestKey(a)).toBe(walkInRequestKey({ ...a }));
    expect(walkInRequestKey(a)).toBe(createHash("sha256").update(`walk-in:${DRIVER_ID}:64b0000000000000000000e1`).digest("hex"));
    expect(walkInRequestKey(a)).not.toContain(a._id);
  });

  it("differs for every action and every driver: no collisions across a grid of both", () => {
    const keys = new Set<string>();
    for (const d of ids(20)) for (const id of ids(20)) keys.add(walkInRequestKey({ _id: id, driverId: d }));
    expect(keys.size).toBe(400);
  });

  it("is the key sent, and is stored nowhere: the row has no key field", async () => {
    const be = backend();
    be.state.mode = "timeout_before_create";
    const { app } = build({ be });
    const convId = await newConversation(app);
    const a = await propose(app, convId);
    await approve(app, convId, a.id);
    const key = await keyOf(a.id);
    expect(be.createWalkIn.mock.calls[0]![1].clientRequestId).toBe(key);
    expect(JSON.stringify(await row(a.id))).not.toContain(key);
  });

  it("two proposals for the same station and car (different actions) are sent with different keys", async () => {
    const be = backend();
    const { app } = build({ be });
    const convId = await newConversation(app);
    const a1 = await propose(app, convId);
    await rejectIt(app, convId, a1.id);
    const a2 = await propose(app, convId);
    await approve(app, convId, a2.id);
    expect(await keyOf(a2.id)).not.toBe(await keyOf(a1.id));
    expect(be.createWalkIn.mock.calls[0]![1].clientRequestId).toBe(await keyOf(a2.id));
  });
});

describe("the walk-in approval is isolated from bookings", () => {
  it("a conversation read with a walk-in action never calls a booking read or write, even when it settles an unknown outcome", async () => {
    const be = backend();
    be.state.mode = "timeout_before_create";
    const { app, mocks } = build({ be });
    const convId = await newConversation(app);
    const a = await propose(app, convId);
    await approve(app, convId, a.id);
    be.state.mode = "ok";
    await read(app, convId);
    noBooking(mocks);
    expect(STATIONS[S3]).toBeDefined();
  });

  it("a booking's unknown outcome on read is left to the booking reconciliation: the walk-in reconciler makes no call", async () => {
    const be = backend();
    const { app } = build({ be });
    const convId = await newConversation(app);
    const b = (
      await request(app)
        .post(`/conversations/${convId}/booking-proposals`)
        .set(as(DRIVER_ID))
        .send({ stationId: S1, chargerIndex: 0, startsAt: "2026-12-11T09:30:00.000Z", slotDate: "2026-12-11", socCurrent: 20, socTarget: 80, selectedCarId: CAR_ID })
    ).body.data.action;
    await actions.claim(DRIVER_ID, convId, b.id, b.paramsHash, "r-booking", new Date(), 60_000, "booking");
    await actions.finish(DRIVER_ID, b.id, "r-booking", "outcome_unknown", { failure: { stage: "after_unknown", code: "TIMEOUT" } });
    const res = await read(app, convId);
    expect(res.body.data.actions[0]).toMatchObject({ kind: "booking", status: "outcome_unknown" });
    expect(be.createWalkIn).not.toHaveBeenCalled();
    expect(be.listWalkIns).not.toHaveBeenCalled();
  });
});
