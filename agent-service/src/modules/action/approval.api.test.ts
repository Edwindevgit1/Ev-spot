/*
 * Phase 5d over HTTP: approve and reject, revalidation, the one booking write, the error map, unknown outcomes and their
 * reconciliation, concurrency, rate limits. EV Spot's booking side is an in-memory fake that behaves like the real server's
 * idempotent POST /bookings (one booking per clientRequestId, replayed after) and lists bookings with their key, so every
 * test can count exactly how many POSTs were made and how many bookings exist. Throwaway MongoDB only.
 */
import mongoose, { Types } from "mongoose";
import request from "supertest";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { createApp } from "../../app.js";
import { AgentDatabase } from "../../shared/config/db.js";
import { call, calls, CAR_ID, fakeEvSpotApi, S1, says, ScriptedLlm, slotsFor } from "../../test/fakes.js";
import { DRIVER_ID, meReply, OTHER_DRIVER_ID, startStubServer, type StubServer, TOKEN } from "../../test/stubServer.js";
import { Orchestrator } from "../agent/orchestration/orchestrator.js";
import { TEMPLATES } from "../agent/orchestration/replies.js";
import { createDriverTools } from "../agent/tools/index.js";
import { DriverAuthService } from "../auth/services/driverAuth.service.js";
import type { UpstreamCredentials } from "../auth/session/UpstreamCredentials.js";
import { Conversation } from "../conversation/models/conversation.model.js";
import { ensureAgentIndexes } from "../conversation/models/index.js";
import { Message } from "../conversation/models/message.model.js";
import { ToolExecution } from "../conversation/models/toolExecution.model.js";
import { ConversationRepository } from "../conversation/repositories/conversation.repository.js";
import { MessageRepository } from "../conversation/repositories/message.repository.js";
import { ToolExecutionRepository } from "../conversation/repositories/toolExecution.repository.js";
import { ConversationService } from "../conversation/services/conversation.service.js";
import { EvSpotApiError, EvSpotUnavailableError } from "../evspot/errors.js";
import type { BookingQuote, CreateBookingRequest, EvSpotBooking } from "../evspot/evspot.api.js";
import { EvSpotClient } from "../evspot/evspot.client.js";
import { PendingAction } from "./models/pendingAction.model.js";
import { PendingActionRepository } from "./repositories/pendingAction.repository.js";
import { type ApprovalApi, ApprovalService } from "./services/approval.service.js";
import { type ProposalReads, ProposalService } from "./services/proposal.service.js";
import { ReconcileService } from "./services/reconcile.service.js";
import { parseWalkInParams } from "./rules/walkInParams.js";

const logger = { info: vi.fn(), warn: vi.fn(), error: vi.fn() };
const database = new AgentDatabase(process.env.MONGODB_URI!.replace(/\/[^/?]+(\?|$)/, "/evspot_agent_approval_test$1"));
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

type Behaviour =
  | "ok"
  | "timeout_after_commit"
  | "timeout_before_commit"
  | "reached_then_hung"
  | "stalled"
  | "unauthorized"
  | "in_progress"
  | "server_error"
  | { refuse: { status: number; code: string; message: string } };
/** What EV Spot's request record for a key looks like (see the server's booking_requests). */
type KeyState = "processing" | "stalled" | "done" | "failed" | "closed";

/**
 * EV Spot's booking side, faithful to the server: one booking per clientRequestId (replayed after), a closed key refuses
 * every request (409 REQUEST_CLOSED), a request still running answers 409 REQUEST_IN_PROGRESS, and closing a key follows
 * the server's proof rules (no record or one refused attempt: closed; done: created; live: in_progress; stalled or more
 * than one attempt: unprovable).
 */
function fakeEvSpotBookings() {
  const store: EvSpotBooking[] = [];
  const keys = new Map<string, { state: KeyState; claims: number }>();
  const next: Behaviour[] = [];
  let n = 0;
  const make = (req: CreateBookingRequest): EvSpotBooking => ({
    id: new Types.ObjectId().toString(),
    reference: `BKG-${String(++n).padStart(8, "0")}`,
    clientRequestId: req.clientRequestId,
    stationId: req.stationId,
    stationName: "Marine Drive Hub",
    chargerId: "EVS-d1-C1",
    startsAt: req.startsAt,
    endsAt: new Date(new Date(req.startsAt).getTime() + 3_600_000).toISOString(),
    bookedAt: new Date().toISOString(),
    socCurrent: req.socCurrent,
    socTarget: req.socTarget,
    energyKwh: 24,
    tariffPaisePerKwh: 1800,
    bookingFeePaise: 3000,
    estimatedCostPaise: 43200,
    amountPaise: 3000,
    refundedPaise: 0,
    paymentStatus: "paid",
    status: "pending",
  });
  const commit = (req: CreateBookingRequest) => {
    const existing = store.find((b) => b.clientRequestId === req.clientRequestId);
    if (existing) return { booking: existing, replayed: true };
    const booking = make(req);
    store.push(booking);
    keys.set(req.clientRequestId, { state: "done", claims: (keys.get(req.clientRequestId)?.claims ?? 0) + 1 });
    return { booking, replayed: false };
  };
  /** A request that reached EV Spot earlier and was left running now finishes and saves its booking. */
  const finishRunning = (req: CreateBookingRequest) => {
    const k = keys.get(req.clientRequestId)!;
    k.state = "processing";
    keys.delete(req.clientRequestId);
    return commit(req);
  };
  const createBooking = vi.fn(async (_c: UpstreamCredentials, req: CreateBookingRequest) => {
    const k = keys.get(req.clientRequestId);
    if (k?.state === "closed") throw new EvSpotApiError(409, "REQUEST_CLOSED", "That booking request was withdrawn and nothing was booked.");
    if (k?.state === "processing") throw new EvSpotApiError(409, "REQUEST_IN_PROGRESS", "Still working on it.");
    if (k?.state === "done") return commit(req);
    const b = next.shift() ?? "ok";
    const claims = (k?.claims ?? 0) + 1;
    if (b === "ok") return commit(req);
    if (b === "timeout_after_commit") {
      commit(req);
      throw new EvSpotUnavailableError("timeout");
    }
    if (b === "timeout_before_commit") throw new EvSpotUnavailableError("timeout");
    if (b === "reached_then_hung") {
      keys.set(req.clientRequestId, { state: "processing", claims });
      throw new EvSpotUnavailableError("timeout");
    }
    if (b === "stalled") {
      keys.set(req.clientRequestId, { state: "stalled", claims });
      throw new EvSpotUnavailableError("timeout");
    }
    if (b === "server_error") throw new EvSpotUnavailableError("server_error", 500);
    if (b === "unauthorized") throw new EvSpotApiError(401, "UNAUTHENTICATED", "Please sign in.");
    if (b === "in_progress") throw new EvSpotApiError(409, "REQUEST_IN_PROGRESS", "Still working on it.");
    keys.set(req.clientRequestId, { state: "failed", claims });
    throw new EvSpotApiError(b.refuse.status, b.refuse.code, b.refuse.message);
  });
  const listBookings = vi.fn(async () => [...store].reverse());
  const closeBookingRequest = vi.fn(async (_c: UpstreamCredentials, key: string) => {
    const k = keys.get(key);
    if (!k) {
      keys.set(key, { state: "closed", claims: 0 });
      return { outcome: "closed" as const };
    }
    if (k.state === "closed") return { outcome: "closed" as const };
    if (k.state === "done") return { outcome: "created" as const, booking: store.find((b) => b.clientRequestId === key)! };
    if (k.state === "processing") return { outcome: "in_progress" as const };
    if (k.state === "failed" && k.claims === 1) {
      k.state = "closed";
      return { outcome: "closed" as const };
    }
    return { outcome: "unprovable" as const };
  });
  return { store, keys, next, createBooking, listBookings, closeBookingRequest, finishRunning };
}

function build(opts: { over?: Parameters<typeof fakeEvSpotApi>[0]; rateLimits?: boolean; llm?: ScriptedLlm } = {}) {
  const fake = fakeEvSpotApi(opts.over);
  const bookings = fakeEvSpotBookings();
  const quoteMock = vi.fn(async () => quote());
  const walletMock = vi.fn(async () => ({ balancePaise: 12_000 }));
  const api = { ...fake.api, bookingQuote: quoteMock, walletBalance: walletMock, listBookings: bookings.listBookings, createBooking: bookings.createBooking };
  // Reconciliation gets only its two calls, as in production.
  const reconciler = new ReconcileService(actions, { listBookings: bookings.listBookings, closeBookingRequest: bookings.closeBookingRequest }, logger);
  const approvals = new ApprovalService(actions, conversationsRepo, api as unknown as ApprovalApi, reconciler, logger);
  const orchestrator = new Orchestrator(opts.llm ?? new ScriptedLlm([says("Hello!")]), createDriverTools(fake.api, logger), { maxIterations: 3, maxToolCalls: 4, llmTimeoutMs: 30_000 }, logger);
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
    approvals,
  );
  const proposals = new ProposalService(actions, conversationsRepo, api as unknown as ProposalReads, { ttlSeconds: 300, retentionDays: 30 }, logger);
  const app = createApp({
    driverAuth: new DriverAuthService(new EvSpotClient(evspot.url, 2000), logger),
    readiness: { check: async () => ({ ready: true, checks: {} }) },
    conversations,
    actions: { proposals, approvals },
    turnsPerMinute: 10,
    trustProxy: 0,
    rateLimits: opts.rateLimits ?? false,
  });
  return { app, bookings, mocks: { ...fake.mocks, quote: quoteMock, wallet: walletMock } };
}
type App = ReturnType<typeof build>["app"];
const as = (id: string) => ({ "X-Session-Role": id, Cookie: `ev_${id}_access=${TOKEN}` });
const newConversation = async (app: App, id = DRIVER_ID) => (await request(app).post("/conversations").set(as(id)).send({})).body.data.conversation.id as string;
const BODY = { stationId: S1, chargerIndex: 0, startsAt: "2026-12-11T09:30:00.000Z", slotDate: "2026-12-11", socCurrent: 20, socTarget: 80, selectedCarId: CAR_ID };

async function proposed(app: App, id = DRIVER_ID) {
  const convId = await newConversation(app, id);
  const res = await request(app).post(`/conversations/${convId}/booking-proposals`).set(as(id)).send(BODY);
  expect(res.status).toBe(201);
  return { convId, action: res.body.data.action as { id: string; paramsHash: string; expiresAt: string } };
}
const approve = (app: App, convId: string, actionId: string, paramsHash: string, id = DRIVER_ID) =>
  request(app).post(`/conversations/${convId}/actions/${actionId}/approve`).set(as(id)).send({ paramsHash });
const reject = (app: App, convId: string, actionId: string, id = DRIVER_ID) => request(app).post(`/conversations/${convId}/actions/${actionId}/reject`).set(as(id)).send({});
const read = async (app: App, convId: string) => (await request(app).get(`/conversations/${convId}`).set(as(DRIVER_ID))).body.data.actions[0];
const row = (id: string) => PendingAction.findById(id).lean();
/** The approval deadline has passed (instead of waiting 5 minutes). */
const pastDeadline = (id: string) => PendingAction.updateOne({ _id: id }, { $set: { expiresAt: new Date(Date.now() - 1000) } });

beforeAll(async () => {
  await database.connect();
  await mongoose.connection.dropDatabase();
  await ensureAgentIndexes();
  evspot = await startStubServer((r) => {
    const id = /ev_([a-f0-9]{24})_access=/.exec(String(r.headers.cookie ?? ""))?.[1];
    return id === DRIVER_ID || id === OTHER_DRIVER_ID ? meReply(id, "user") : { status: 401, body: { success: false, message: "Please sign in.", code: "UNAUTHENTICATED" } };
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

describe("approving", () => {
  it("creates the booking once, with the stored params and the action id as EV Spot's key, and reports EV Spot's status and fee", async () => {
    const { app, bookings } = build();
    const { convId, action } = await proposed(app);
    const res = await approve(app, convId, action.id, action.paramsHash);
    expect(res.status).toBe(200);
    expect(res.body.data.replayed).toBeUndefined();
    const a = res.body.data.action;
    expect(a.status).toBe("succeeded");
    expect(a.result).toMatchObject({ bookingId: bookings.store[0]!.id, reference: "BKG-00000001", bookingStatus: "pending", bookingFeePaise: 3000 });
    expect(a.result.message).toBe("Request sent (BKG-00000001). The station has not confirmed yet. ₹30 was taken from your wallet.");
    expect(a.result.message).not.toMatch(/confirmed your/);
    expect(bookings.createBooking).toHaveBeenCalledTimes(1);
    const [creds, req] = bookings.createBooking.mock.calls[0]!;
    expect((creds as { sessionKey: string }).sessionKey).toBe(DRIVER_ID);
    expect(req).toEqual({ stationId: S1, carId: CAR_ID, startsAt: "2026-12-11T09:30:00.000Z", socCurrent: 20, socTarget: 80, chargerIndex: 0, clientRequestId: action.id });
    expect((await row(action.id))!.live).toBeUndefined();
  });

  it("repeating it returns the stored result (replayed) and sends nothing", async () => {
    const { app, bookings } = build();
    const { convId, action } = await proposed(app);
    const first = await approve(app, convId, action.id, action.paramsHash);
    const again = await approve(app, convId, action.id, action.paramsHash);
    expect(again.status).toBe(200);
    expect(again.body.data.replayed).toBe(true);
    expect(again.body.data.action.result).toEqual(first.body.data.action.result);
    expect(bookings.createBooking).toHaveBeenCalledTimes(1);
  });

  it("concurrent approvals: exactly one POST to EV Spot and one booking; the others see it in progress or replayed", async () => {
    const { app, bookings } = build();
    const { convId, action } = await proposed(app);
    const results = await Promise.all(Array.from({ length: 10 }, () => approve(app, convId, action.id, action.paramsHash)));
    expect(results.every((r) => r.status === 200)).toBe(true);
    expect(bookings.createBooking).toHaveBeenCalledTimes(1);
    expect(bookings.store).toHaveLength(1);
    const fresh = results.filter((r) => !r.body.data.replayed && !r.body.data.inProgress);
    expect(fresh).toHaveLength(1);
    for (const r of results.filter((x) => x.body.data.inProgress)) expect(r.body.data.action.status).toBe("approving");
    expect((await row(action.id))!.status).toBe("succeeded");
  });

  it("an approval arriving while another is inside the EV Spot call gets the in-progress state and sends nothing", async () => {
    const { app, bookings } = build();
    const { convId, action } = await proposed(app);
    let release!: () => void;
    const gate = new Promise<void>((r) => (release = r));
    const real = bookings.createBooking.getMockImplementation()!;
    let entered!: () => void;
    const inside = new Promise<void>((r) => (entered = r));
    bookings.createBooking.mockImplementationOnce(async (...args: Parameters<typeof real>) => {
      entered();
      await gate;
      return await real(...args);
    });
    const first = approve(app, convId, action.id, action.paramsHash).then((r) => r);
    await inside;
    const second = await approve(app, convId, action.id, action.paramsHash);
    expect(second.status).toBe(200);
    expect(second.body.data.inProgress).toBe(true);
    expect(second.body.data.action.status).toBe("approving");
    release();
    expect((await first).body.data.action.status).toBe("succeeded");
    expect(bookings.createBooking).toHaveBeenCalledTimes(1);
  });

  it.each([
    ["no hash", {}],
    ["a malformed hash", { paramsHash: "abc" }],
    ["booking details in the body", { paramsHash: "a".repeat(64), stationId: S1 }],
    ["a model-made approval flag", { paramsHash: "a".repeat(64), approved: true }],
  ])("refuses %s with 400 and sends nothing", async (_l, body) => {
    const { app, bookings } = build();
    const { convId, action } = await proposed(app);
    const res = await request(app).post(`/conversations/${convId}/actions/${action.id}/approve`).set(as(DRIVER_ID)).send(body);
    expect(res.status).toBe(400);
    expect(bookings.createBooking).not.toHaveBeenCalled();
    expect((await row(action.id))!.status).toBe("proposed");
  });

  it("a hash other than the one shown is refused (409 ACTION_CHANGED) and nothing is sent", async () => {
    const { app, bookings } = build();
    const { convId, action } = await proposed(app);
    const res = await approve(app, convId, action.id, "b".repeat(64));
    expect(res.status).toBe(409);
    expect(res.body.code).toBe("ACTION_CHANGED");
    expect(bookings.createBooking).not.toHaveBeenCalled();
  });

  it("another driver, another conversation, or an unknown action: 404, and nothing is sent", async () => {
    const { app, bookings } = build();
    const { convId, action } = await proposed(app);
    expect((await approve(app, convId, action.id, action.paramsHash, OTHER_DRIVER_ID)).status).toBe(404);
    const otherConv = await newConversation(app);
    expect((await approve(app, otherConv, action.id, action.paramsHash)).status).toBe(404);
    expect((await approve(app, convId, new Types.ObjectId().toString(), action.paramsHash)).status).toBe(404);
    expect(bookings.createBooking).not.toHaveBeenCalled();
    expect((await row(action.id))!.status).toBe("proposed");
  });

  it("an expired, rejected or superseded proposal cannot be approved (409 ACTION_NOT_PENDING), and nothing is sent", async () => {
    const { app, bookings } = build();
    const expired = await proposed(app);
    await PendingAction.updateOne({ _id: expired.action.id }, { expiresAt: new Date(Date.now() - 1) });
    expect((await approve(app, expired.convId, expired.action.id, expired.action.paramsHash)).body.code).toBe("ACTION_NOT_PENDING");
    const rejected = await proposed(app);
    await reject(app, rejected.convId, rejected.action.id);
    expect((await approve(app, rejected.convId, rejected.action.id, rejected.action.paramsHash)).body.code).toBe("ACTION_NOT_PENDING");
    const old = await proposed(app);
    await request(app)
      .post(`/conversations/${old.convId}/booking-proposals`)
      .set(as(DRIVER_ID))
      .send({ ...BODY, socTarget: 90 });
    expect((await approve(app, old.convId, old.action.id, old.action.paramsHash)).body.code).toBe("ACTION_NOT_PENDING");
    expect(bookings.createBooking).not.toHaveBeenCalled();
  });
});

describe("revalidation before the booking is sent", () => {
  it("a slot taken since the proposal: stale, nothing sent, nothing charged", async () => {
    const { app, bookings, mocks } = build();
    const { convId, action } = await proposed(app);
    mocks.bookingSlots.mockImplementation(async (_c: unknown, q: { stationId: string; date: string }) => ({
      ...slotsFor(q.stationId, q.date),
      chargers: slotsFor(q.stationId, q.date).chargers.map((c) => ({ ...c, slots: c.slots.slice(1) })),
    }));
    const a = (await approve(app, convId, action.id, action.paramsHash)).body.data.action;
    expect(a).toMatchObject({ status: "stale", failure: { stage: "before_create", code: "SLOT_UNAVAILABLE" } });
    expect(a.failure.message).toBe("That slot is no longer available. Nothing was booked.");
    expect(bookings.createBooking).not.toHaveBeenCalled();
  });

  it.each([
    ["the tariff", { tariffPaisePerKwh: 2000 }],
    ["the booking fee", { amountPaise: 5000, bookingFeePaise: 5000 }],
    ["the energy", { energyKwh: 30 }],
  ])("a change in %s: stale (details changed), nothing sent", async (_l, change) => {
    const { app, bookings, mocks } = build();
    const { convId, action } = await proposed(app);
    mocks.quote.mockResolvedValue(quote(change));
    const a = (await approve(app, convId, action.id, action.paramsHash)).body.data.action;
    expect(a).toMatchObject({ status: "stale", failure: { code: "DETAILS_CHANGED" } });
    expect(bookings.createBooking).not.toHaveBeenCalled();
  });

  it("a quote now for another charger: stale, nothing sent", async () => {
    const { app, bookings, mocks } = build();
    const { convId, action } = await proposed(app);
    mocks.quote.mockResolvedValue(quote({ chargerId: "EVS-d1-C2" }));
    expect((await approve(app, convId, action.id, action.paramsHash)).body.data.action.status).toBe("stale");
    expect(bookings.createBooking).not.toHaveBeenCalled();
  });

  it("a wallet short of the fee: failed before creation, nothing sent", async () => {
    const { app, bookings, mocks } = build();
    const { convId, action } = await proposed(app);
    mocks.wallet.mockResolvedValue({ balancePaise: 2999 });
    const a = (await approve(app, convId, action.id, action.paramsHash)).body.data.action;
    expect(a).toMatchObject({ status: "failed_before_create", failure: { stage: "before_create", code: "INSUFFICIENT_BALANCE" } });
    expect(bookings.createBooking).not.toHaveBeenCalled();
  });

  it("EV Spot unreachable while rechecking: failed before creation (nothing was sent)", async () => {
    const { app, bookings, mocks } = build();
    const { convId, action } = await proposed(app);
    mocks.quote.mockRejectedValue(new EvSpotUnavailableError("network"));
    expect((await approve(app, convId, action.id, action.paramsHash)).body.data.action).toMatchObject({ status: "failed_before_create", failure: { code: "UPSTREAM_UNAVAILABLE" } });
    expect(bookings.createBooking).not.toHaveBeenCalled();
  });

  it("a session that expired while rechecking: 401, the proposal is approvable again", async () => {
    const { app, bookings, mocks } = build();
    const { convId, action } = await proposed(app);
    mocks.wallet.mockRejectedValueOnce(new EvSpotApiError(401, "UNAUTHENTICATED", "Please sign in."));
    expect((await approve(app, convId, action.id, action.paramsHash)).status).toBe(401);
    expect((await row(action.id))!.status).toBe("proposed");
    expect((await approve(app, convId, action.id, action.paramsHash)).body.data.action.status).toBe("succeeded");
    expect(bookings.createBooking).toHaveBeenCalledTimes(1);
  });

  it("an unexpected failure before sending gives the claim back (500) and nothing is sent", async () => {
    const { app, bookings, mocks } = build();
    const { convId, action } = await proposed(app);
    mocks.wallet.mockRejectedValueOnce(new Error("bug"));
    expect((await approve(app, convId, action.id, action.paramsHash)).status).toBe(500);
    expect((await row(action.id))!.status).toBe("proposed");
    expect(bookings.createBooking).not.toHaveBeenCalled();
  });
});

describe("EV Spot's answer to the booking", () => {
  it.each([
    [400, "INSUFFICIENT_BALANCE", "Your wallet balance is too low."],
    [409, "SLOT_TAKEN", "That slot was just taken."],
    [409, "DRIVER_ALREADY_BOOKED", "You already have a booking at that time."],
    [404, "NOT_FOUND", "Station not found."],
  ])("%s %s: failed before creation, with EV Spot's message and 'Nothing was booked.'", async (status, code, message) => {
    const { app, bookings } = build();
    const { convId, action } = await proposed(app);
    bookings.next.push({ refuse: { status, code, message } });
    const a = (await approve(app, convId, action.id, action.paramsHash)).body.data.action;
    expect(a).toMatchObject({ status: "failed_before_create", failure: { stage: "before_create", code, message: `${message} Nothing was booked.` } });
    expect(bookings.store).toHaveLength(0);
    expect((await approve(app, convId, action.id, action.paramsHash)).body.data.action.status).toBe("failed_before_create"); // terminal
    expect(bookings.createBooking).toHaveBeenCalledTimes(1);
  });

  it("401 on the booking itself: back to proposed (EV Spot's auth runs first, so nothing was made); approving again works once", async () => {
    const { app, bookings } = build();
    const { convId, action } = await proposed(app);
    bookings.next.push("unauthorized");
    expect((await approve(app, convId, action.id, action.paramsHash)).status).toBe(401);
    expect((await row(action.id))!.status).toBe("proposed");
    expect((await approve(app, convId, action.id, action.paramsHash)).body.data.action.status).toBe("succeeded");
    expect(bookings.store).toHaveLength(1);
  });

  it.each(["timeout_before_commit", "server_error", "in_progress"] as const)("%s: outcome unknown, never reported as a failure", async (b) => {
    const { app, bookings } = build();
    const { convId, action } = await proposed(app);
    bookings.next.push(b);
    const a = (await approve(app, convId, action.id, action.paramsHash)).body.data.action;
    expect(a.status).toBe("outcome_unknown");
    expect(a.failure.stage).toBe("after_unknown");
    expect(a.failure.message).toBe("Checking whether your request went through…");
    expect(a.failure.message).not.toContain("Nothing was booked");
  });
});

describe("unknown outcomes are reconciled, never sent as a new booking", () => {
  it("a timeout after EV Spot made the booking: reading the conversation finds it by its key; no second POST", async () => {
    const { app, bookings } = build();
    const { convId, action } = await proposed(app);
    bookings.next.push("timeout_after_commit");
    expect((await approve(app, convId, action.id, action.paramsHash)).body.data.action.status).toBe("outcome_unknown");
    const a = await read(app, convId);
    expect(a).toMatchObject({ id: action.id, status: "succeeded", result: { bookingId: bookings.store[0]!.id, bookingStatus: "pending" } });
    expect(bookings.createBooking).toHaveBeenCalledTimes(1);
    expect(bookings.store).toHaveLength(1);
  });

  it("approving again while unknown reconciles instead of sending", async () => {
    const { app, bookings } = build();
    const { convId, action } = await proposed(app);
    bookings.next.push("timeout_after_commit");
    await approve(app, convId, action.id, action.paramsHash);
    const again = await approve(app, convId, action.id, action.paramsHash);
    expect(again.body.data.action.status).toBe("succeeded");
    expect(bookings.createBooking).toHaveBeenCalledTimes(1);
  });

  it("not found and still within the deadline: the same keyed request is sent again; one booking in all", async () => {
    const { app, bookings } = build();
    const { convId, action } = await proposed(app);
    bookings.next.push("timeout_before_commit");
    await approve(app, convId, action.id, action.paramsHash);
    const a = await read(app, convId);
    expect(a.status).toBe("succeeded");
    expect(bookings.createBooking).toHaveBeenCalledTimes(2);
    expect(bookings.createBooking.mock.calls[1]![1]).toMatchObject({ clientRequestId: action.id });
    expect(bookings.store).toHaveLength(1);
  });

  it("many readers at once: one booking, resolved once", async () => {
    const { app, bookings } = build();
    const { convId, action } = await proposed(app);
    bookings.next.push("timeout_before_commit");
    await approve(app, convId, action.id, action.paramsHash);
    await Promise.all(Array.from({ length: 6 }, () => read(app, convId)));
    expect(bookings.store).toHaveLength(1);
    const r = await row(action.id);
    expect(r!.status).toBe("succeeded");
    expect(r!.history.filter((h) => h.status === "succeeded")).toHaveLength(1);
  });

  it("never reached EV Spot, past the deadline: EV Spot closes the key, so failed is final; the delayed original is then refused", async () => {
    const { app, bookings } = build();
    const { convId, action } = await proposed(app);
    bookings.next.push("timeout_before_commit");
    const sent = bookings.createBooking.mock.calls.length;
    await approve(app, convId, action.id, action.paramsHash);
    await pastDeadline(action.id);
    const a = await read(app, convId);
    expect(a).toMatchObject({ status: "failed_before_create", failure: { stage: "after_unknown", code: "NOT_CREATED" } });
    expect(bookings.closeBookingRequest).toHaveBeenCalledTimes(1);
    expect(bookings.createBooking.mock.calls.length).toBe(sent + 1); // no re-send after the deadline
    // The original, delayed on the network, finally arrives: refused, and nothing is booked or charged.
    const [creds, req] = bookings.createBooking.mock.calls[0]!;
    await expect(bookings.createBooking(creds, req)).rejects.toMatchObject({ code: "REQUEST_CLOSED" });
    expect(bookings.store).toHaveLength(0);
    expect((await read(app, convId)).status).toBe("failed_before_create");
  });

  it("still running at EV Spot when reconciling: stays unknown (never a false failure), then succeeds when it finishes", async () => {
    const { app, bookings } = build();
    const { convId, action } = await proposed(app);
    bookings.next.push("reached_then_hung");
    await approve(app, convId, action.id, action.paramsHash);
    await pastDeadline(action.id);
    for (let i = 0; i < 3; i++) expect((await read(app, convId)).status).toBe("outcome_unknown");
    expect(bookings.store).toHaveLength(0);
    bookings.finishRunning(bookings.createBooking.mock.calls[0]![1]);
    expect(await read(app, convId)).toMatchObject({ status: "succeeded", result: { bookingId: bookings.store[0]!.id } });
    expect(bookings.store).toHaveLength(1);
  });

  it("stalled at EV Spot (unprovable): stays unknown however often it is read; never reported failed, never re-sent after the deadline", async () => {
    const { app, bookings } = build();
    const { convId, action } = await proposed(app);
    bookings.next.push("stalled");
    await approve(app, convId, action.id, action.paramsHash);
    await pastDeadline(action.id);
    for (let i = 0; i < 5; i++) expect((await read(app, convId)).status).toBe("outcome_unknown");
    expect(bookings.createBooking).toHaveBeenCalledTimes(1);
    expect((await row(action.id))!.failure!.code).not.toBe("NOT_CREATED");
  });

  it("within the deadline, the same-key retry is refused and it was the only attempt: closed, so failed is final", async () => {
    const { app, bookings } = build();
    const { convId, action } = await proposed(app);
    bookings.next.push("timeout_before_commit", { refuse: { status: 409, code: "SLOT_TAKEN", message: "That slot was just taken." } });
    await approve(app, convId, action.id, action.paramsHash);
    const a = await read(app, convId);
    expect(a).toMatchObject({ status: "failed_before_create", failure: { stage: "after_unknown", code: "SLOT_TAKEN", message: "That slot was just taken." } });
    expect(bookings.store).toHaveLength(0);
  });

  it("within the deadline, the same-key retry is refused but an earlier attempt had reached EV Spot: unprovable, stays unknown", async () => {
    const { app, bookings } = build();
    const { convId, action } = await proposed(app);
    bookings.next.push("stalled");
    await approve(app, convId, action.id, action.paramsHash);
    // The earlier attempt was refused at EV Spot after all; the same-key retry restarts it and is refused too (two attempts).
    bookings.keys.set(action.id, { state: "failed", claims: 1 });
    bookings.next.push({ refuse: { status: 409, code: "SLOT_TAKEN", message: "That slot was just taken." } });
    expect((await read(app, convId)).status).toBe("outcome_unknown");
    expect(bookings.keys.get(action.id)).toMatchObject({ state: "failed", claims: 2 });
    expect(bookings.closeBookingRequest).toHaveBeenCalledTimes(1);
  });

  it("within the deadline, EV Spot says the earlier attempt is still running: stays unknown, key not closed", async () => {
    const { app, bookings } = build();
    const { convId, action } = await proposed(app);
    bookings.next.push("reached_then_hung");
    await approve(app, convId, action.id, action.paramsHash);
    expect((await read(app, convId)).status).toBe("outcome_unknown");
    expect(bookings.closeBookingRequest).not.toHaveBeenCalled();
    expect(bookings.keys.get(action.id)!.state).toBe("processing");
  });

  it("EV Spot unreachable while reconciling: still unknown, and the read itself still works", async () => {
    const { app, bookings } = build();
    const { convId, action } = await proposed(app);
    bookings.next.push("timeout_before_commit");
    await approve(app, convId, action.id, action.paramsHash);
    bookings.listBookings.mockRejectedValueOnce(new EvSpotUnavailableError("network"));
    const res = await request(app).get(`/conversations/${convId}`).set(as(DRIVER_ID));
    expect(res.status).toBe(200);
    expect(res.body.data.actions[0].status).toBe("outcome_unknown");
  });

  it("a process that died after EV Spot made the booking: the claim lapses, the next read reconciles it to the booking", async () => {
    const { app, bookings } = build();
    const { convId, action } = await proposed(app);
    const finish = vi.spyOn(PendingActionRepository.prototype, "finish").mockRejectedValueOnce(new Error("process died"));
    expect((await approve(app, convId, action.id, action.paramsHash)).status).toBe(500);
    finish.mockRestore();
    expect((await row(action.id))!.status).toBe("approving"); // not given back: the booking may exist
    expect(bookings.store).toHaveLength(1);
    await PendingAction.updateOne({ _id: action.id }, { "claim.leaseUntil": new Date(Date.now() - 1) });
    expect((await read(app, convId)).status).toBe("succeeded");
    expect(bookings.createBooking).toHaveBeenCalledTimes(1);
  });
});

describe("rejecting", () => {
  it("rejects a proposal (repeatable), and a rejected proposal can't be approved", async () => {
    const { app, bookings } = build();
    const { convId, action } = await proposed(app);
    const r = await reject(app, convId, action.id);
    expect(r.status).toBe(200);
    expect(r.body.data.action.status).toBe("rejected");
    expect((await reject(app, convId, action.id)).body.data.action.status).toBe("rejected");
    expect((await approve(app, convId, action.id, action.paramsHash)).status).toBe(409);
    expect(bookings.createBooking).not.toHaveBeenCalled();
  });

  it("can't reject one that succeeded or is being approved; another driver gets 404", async () => {
    const { app } = build();
    const { convId, action } = await proposed(app);
    expect((await reject(app, convId, action.id, OTHER_DRIVER_ID)).status).toBe(404);
    await approve(app, convId, action.id, action.paramsHash);
    const res = await reject(app, convId, action.id);
    expect(res.status).toBe(409);
    expect(res.body.code).toBe("ACTION_NOT_PENDING");
    expect((await row(action.id))!.status).toBe("succeeded");
  });

  it("reject racing approve: one wins; at most one POST", async () => {
    const { app, bookings } = build();
    for (let round = 0; round < 5; round++) {
      const { convId, action } = await proposed(app);
      await Promise.all([approve(app, convId, action.id, action.paramsHash), reject(app, convId, action.id)]);
      const s = (await row(action.id))!.status;
      expect(["succeeded", "rejected"]).toContain(s);
    }
    expect(bookings.createBooking.mock.calls.length).toBeLessThanOrEqual(5);
    expect(new Set(bookings.store.map((b) => b.clientRequestId)).size).toBe(bookings.store.length);
  });
});

describe("rate limits", () => {
  it("approvals about 10 a minute and proposals about 20 a minute, per driver", async () => {
    const { app } = build({ rateLimits: true });
    const { convId, action } = await proposed(app);
    const approvals = [];
    for (let i = 0; i < 11; i++) approvals.push((await approve(app, convId, action.id, action.paramsHash)).status);
    expect(approvals.slice(0, 10).every((s) => s === 200)).toBe(true);
    expect(approvals[10]).toBe(429);
    const proposals = [];
    for (let i = 0; i < 20; i++) proposals.push((await request(app).post(`/conversations/${convId}/booking-proposals`).set(as(DRIVER_ID)).send(BODY)).status);
    expect(proposals.at(-1)).toBe(429); // 1 earlier + 19 here = 20 allowed, the 21st refused
    expect(proposals.slice(0, 19).every((s) => s !== 429)).toBe(true);
  });
});

describe("guards run once", () => {
  it("a proposal or approval checks the session with EV Spot once and counts once against the driver limit", async () => {
    const { app } = build({ rateLimits: true });
    const before = evspot.requests.length;
    const { convId, action } = await proposed(app);
    await approve(app, convId, action.id, action.paramsHash);
    const authCalls = evspot.requests.slice(before).filter((r) => r.path === "/auth/me").length;
    expect(authCalls).toBe(3); // create conversation, propose, approve
  });
});

describe("typed answers in chat never approve, reject or change an action (Phase 5e)", () => {
  let seq = 0;
  const say = (app: App, convId: string, text: string, id = DRIVER_ID) =>
    request(app)
      .post(`/conversations/${convId}/messages`)
      .set(as(id))
      .send({ text, clientMessageId: `typed-${++seq}-${Date.now()}`, context: { selectedCarId: CAR_ID } });
  /** What a turn could change on an action: compared before and after. */
  const snapshot = async (id: string) => {
    const r = (await row(id))!;
    return { status: r.status, live: r.live, paramsHash: r.paramsHash, claim: r.claim, result: r.result, failure: r.failure, history: r.history.length, expiresAt: r.expiresAt };
  };

  /** Every method that can move an action or check one with EV Spot. A typed answer may call none of them. */
  const stateChangers = () => [
    ...(
      ["create", "claim", "releaseClaim", "finish", "resolveUnknown", "reject", "expireDue", "recoverLostClaims", "supersedeProposed", "cancelForConversation", "deleteForConversation"] as const
    ).map((m) => vi.spyOn(actions, m)),
    ...(["approve", "reject", "reconcile", "reconcileConversation"] as const).map((m) => vi.spyOn(ApprovalService.prototype, m)),
    ...(["findBooking", "closeKey", "succeeded", "notCreated"] as const).map((m) => vi.spyOn(ReconcileService.prototype, m)),
  ];
  /** The conversation's stored agent state (the list and the map selection), as stored. */
  const storedState = async (convId: string) => JSON.stringify((await Conversation.findById(convId).lean())!.state);

  it("with a proposal open: every typed answer, even the exact hash, gets the card wording; no model call, no tool, no EV Spot request, nothing changes", async () => {
    const llm = new ScriptedLlm([]);
    const { app, bookings, mocks } = build({ llm });
    const { convId, action } = await proposed(app);
    // A list and a map selection, so a change to the conversation's state would show.
    await Conversation.updateOne(
      { _id: convId },
      {
        $set: {
          state: {
            lastResults: [{ position: 1, stationId: new Types.ObjectId(S1), name: "Marine Drive Hub" }],
            lastResultsAt: new Date(),
            selectedStation: { stationId: new Types.ObjectId(S1), name: "Marine Drive Hub", selectedAt: new Date() },
          },
        },
      },
    );
    const beforeAction = await snapshot(action.id);
    const beforeState = await storedState(convId);
    const evspotCalls = () =>
      Object.values({ ...mocks, ...bookings })
        .filter((m) => vi.isMockFunction(m))
        .reduce((n, m) => n + (m as { mock: { calls: unknown[] } }).mock.calls.length, 0);
    const evspotBefore = evspotCalls();
    const spies = stateChangers();
    try {
      for (const text of [
        "yes",
        "Yes, book it.",
        "CONFIRM",
        "  confirm  ",
        "go ahead",
        "approve",
        `approve ${action.paramsHash}`,
        action.paramsHash,
        "ok 👍",
        "no",
        "cancel it",
        "reject",
        "haan, mat karo",
      ]) {
        const res = await say(app, convId, text);
        expect(res.status, text).toBe(200);
        expect(res.body.data.assistantMessage.text, text).toBe(TEMPLATES.USE_ACTION_CARD);
        expect(res.body.data.meta, text).toMatchObject({ llmCalls: 0, toolCalls: [] });
      }
      for (const spy of spies) expect(spy, spy.getMockName()).not.toHaveBeenCalled();
    } finally {
      for (const spy of spies) spy.mockRestore();
    }
    expect(llm.requests).toHaveLength(0);
    expect(evspotCalls()).toBe(evspotBefore);
    expect(bookings.createBooking).not.toHaveBeenCalled();
    expect(await ToolExecution.countDocuments({ conversationId: convId })).toBe(0);
    expect(await snapshot(action.id)).toEqual(beforeAction);
    expect(await storedState(convId)).toBe(beforeState);
    expect(await read(app, convId)).toMatchObject({ id: action.id, status: "proposed" });
  });

  it("with a proposal open, an ordinary question still gets a normal read-only answer, and the proposal is untouched", async () => {
    const llm = new ScriptedLlm([calls(call("find_compatible_stations", { sortBy: "cheapest" })), says("Here you go.")]);
    const { app, bookings, mocks } = build({ llm });
    const { convId, action } = await proposed(app);
    const before = await snapshot(action.id);
    const res = await request(app)
      .post(`/conversations/${convId}/messages`)
      .set(as(DRIVER_ID))
      .send({ text: "Show me the cheapest station.", clientMessageId: `typed-normal-${Date.now()}`, context: { selectedCarId: CAR_ID, location: { lat: 9.97, lng: 76.28 } } });
    expect(res.status).toBe(200);
    expect(res.body.data.outcome).toBe("answered");
    expect(res.body.data.assistantMessage.text).toContain("Cheapest compatible stations");
    expect(res.body.data.meta.toolCalls).toEqual([{ tool: "find_compatible_stations", ok: true }]);
    expect(mocks.nearbyStations).toHaveBeenCalledTimes(1);
    expect(await snapshot(action.id)).toEqual(before);
    expect(bookings.createBooking).not.toHaveBeenCalled();
  });

  it.each(["Can you confirm which charger is available?", "Is the charger free? 👍"])(
    "with a proposal open, the question %j is not an answer: it reaches the model as usual and the proposal is untouched",
    async (text) => {
      const llm = new ScriptedLlm([says("Here you go.")]);
      const { app, bookings } = build({ llm });
      const { convId, action } = await proposed(app);
      const before = await snapshot(action.id);
      const res = await say(app, convId, text);
      expect(res.status).toBe(200);
      expect(res.body.data.assistantMessage.text).not.toBe(TEMPLATES.USE_ACTION_CARD);
      expect(res.body.data.meta.llmCalls).toBe(1);
      expect(llm.requests).toHaveLength(1);
      expect(await snapshot(action.id)).toEqual(before);
      expect(bookings.createBooking).not.toHaveBeenCalled();
    },
  );

  it("the Approve button still works afterwards and books once; typing 'yes' again after success sends nothing more", async () => {
    const llm = new ScriptedLlm([says("Done, your booking is confirmed.")]);
    const { app, bookings } = build({ llm });
    const { convId, action } = await proposed(app);
    await say(app, convId, "yes book it");
    expect((await approve(app, convId, action.id, action.paramsHash)).body.data.action.status).toBe("succeeded");
    // No request is open now: the message is ordinary chat, and the model's claim is replaced by fixed wording.
    const after = await say(app, convId, "yes");
    expect(after.status).toBe(200);
    expect(after.body.data.assistantMessage.text).not.toMatch(/confirmed/i);
    expect(llm.requests).toHaveLength(1);
    expect(bookings.createBooking).toHaveBeenCalledTimes(1);
    expect(bookings.store).toHaveLength(1);
  });

  it("while an approval is inside the EV Spot call: typed 'yes confirm' gets the in-progress wording and sends nothing; one booking in all", async () => {
    const llm = new ScriptedLlm([]);
    const { app, bookings } = build({ llm });
    const { convId, action } = await proposed(app);
    let release!: () => void;
    const gate = new Promise<void>((r) => (release = r));
    let entered!: () => void;
    const inside = new Promise<void>((r) => (entered = r));
    const real = bookings.createBooking.getMockImplementation()!;
    bookings.createBooking.mockImplementationOnce(async (...args: Parameters<typeof real>) => {
      entered();
      await gate;
      return await real(...args);
    });
    const first = approve(app, convId, action.id, action.paramsHash).then((r) => r);
    await inside;
    const typed = await say(app, convId, "yes confirm");
    expect(typed.body.data.assistantMessage.text).toBe(TEMPLATES.ACTION_IN_PROGRESS);
    expect((await row(action.id))!.status).toBe("approving");
    release();
    expect((await first).body.data.action.status).toBe("succeeded");
    expect(bookings.createBooking).toHaveBeenCalledTimes(1);
    expect(llm.requests).toHaveLength(0);
  });

  it("an unknown outcome: typed 'confirm' neither sends nor reconciles; reading the conversation reconciles to the one booking; deletion stays refused until then", async () => {
    const llm = new ScriptedLlm([]);
    const { app, bookings } = build({ llm });
    const { convId, action } = await proposed(app);
    bookings.next.push("timeout_after_commit");
    expect((await approve(app, convId, action.id, action.paramsHash)).body.data.action.status).toBe("outcome_unknown");
    const listed = bookings.listBookings.mock.calls.length;
    const before = await snapshot(action.id);
    const spies = stateChangers();
    try {
      for (const text of ["confirm", "cancel", "yes"]) {
        const res = await say(app, convId, text);
        expect(res.body.data.assistantMessage.text, text).toBe(TEMPLATES.ACTION_IN_PROGRESS);
      }
      for (const spy of spies) expect(spy, spy.getMockName()).not.toHaveBeenCalled();
    } finally {
      for (const spy of spies) spy.mockRestore();
    }
    expect(await snapshot(action.id)).toEqual(before);
    expect(bookings.listBookings.mock.calls.length).toBe(listed);
    expect(bookings.closeBookingRequest).not.toHaveBeenCalled();
    expect((await row(action.id))!.status).toBe("outcome_unknown");
    // Deleting the conversation is still refused while the outcome is unknown: the booking may exist.
    const blocked = await request(app).delete(`/conversations/${convId}`).set(as(DRIVER_ID));
    expect([blocked.status, blocked.body.code]).toEqual([409, "ACTION_IN_PROGRESS"]);
    expect(await read(app, convId)).toMatchObject({ status: "succeeded", result: { bookingId: bookings.store[0]!.id, bookingStatus: "pending" } });
    expect(bookings.createBooking).toHaveBeenCalledTimes(1);
    expect(bookings.store).toHaveLength(1);
    expect(llm.requests).toHaveLength(0);
  });

  it("another driver: their 'yes' never sees this driver's proposal, and they cannot post into this conversation", async () => {
    const llm = new ScriptedLlm([says("Hello!")]);
    const { app, bookings } = build({ llm });
    const { convId, action } = await proposed(app);
    const before = await snapshot(action.id);
    const theirs = await newConversation(app, OTHER_DRIVER_ID);
    const res = await say(app, theirs, "yes", OTHER_DRIVER_ID);
    expect(res.status).toBe(200);
    expect(res.body.data.assistantMessage.text).not.toBe(TEMPLATES.USE_ACTION_CARD);
    expect(llm.requests).toHaveLength(1);
    expect((await say(app, convId, "yes", OTHER_DRIVER_ID)).status).toBe(404);
    expect(await snapshot(action.id)).toEqual(before);
    expect(bookings.createBooking).not.toHaveBeenCalled();
  });

  it("a proposal past its deadline does not count as open, and the turn itself leaves it untouched; it still can't be approved", async () => {
    const llm = new ScriptedLlm([says("Hello!")]);
    const { app, bookings } = build({ llm });
    const { convId, action } = await proposed(app);
    await pastDeadline(action.id);
    const before = await snapshot(action.id);
    const res = await say(app, convId, "yes");
    expect(res.body.data.assistantMessage.text).not.toBe(TEMPLATES.USE_ACTION_CARD);
    expect(await snapshot(action.id)).toEqual(before);
    expect((await approve(app, convId, action.id, action.paramsHash)).body.code).toBe("ACTION_NOT_PENDING");
    expect(bookings.createBooking).not.toHaveBeenCalled();
  });

  it("after a new proposal supersedes the old one, pasting the old hash in chat changes neither; only the new card's hash can approve", async () => {
    const llm = new ScriptedLlm([]);
    const { app, bookings } = build({ llm });
    const old = await proposed(app);
    const next = await request(app)
      .post(`/conversations/${old.convId}/booking-proposals`)
      .set(as(DRIVER_ID))
      .send({ ...BODY, socTarget: 90 });
    const fresh = next.body.data.action as { id: string; paramsHash: string };
    const before = [await snapshot(old.action.id), await snapshot(fresh.id)];
    const res = await say(app, old.convId, `approve ${old.action.paramsHash}`);
    expect(res.body.data.assistantMessage.text).toBe(TEMPLATES.USE_ACTION_CARD);
    expect([await snapshot(old.action.id), await snapshot(fresh.id)]).toEqual(before);
    expect(before[0]!.status).toBe("superseded");
    expect((await approve(app, old.convId, old.action.id, old.action.paramsHash)).body.code).toBe("ACTION_NOT_PENDING");
    expect((await approve(app, old.convId, fresh.id, old.action.paramsHash)).body.code).toBe("ACTION_CHANGED");
    expect(bookings.createBooking).not.toHaveBeenCalled();
    expect((await approve(app, old.convId, fresh.id, fresh.paramsHash)).body.data.action.status).toBe("succeeded");
    expect(bookings.createBooking).toHaveBeenCalledTimes(1);
  });
});

describe("walk-in actions are not the booking routes' to approve, reject, show or reconcile (Phase 6b)", () => {
  const walkIn = parseWalkInParams({ stationId: S1, carId: CAR_ID });
  /** A live walk-in action in a new conversation, made through the repository (the proposal API for walk-ins is Phase 6c). */
  async function walkInProposal(app: App, id = DRIVER_ID) {
    const convId = await newConversation(app, id);
    const r = await actions.create(id, convId, {
      kind: "walk_in",
      params: walkIn.params,
      paramsHash: walkIn.paramsHash,
      expiresAt: new Date(Date.now() + 300_000),
      retainUntil: new Date(Date.now() + 86_400_000),
    });
    if (r.kind !== "created") throw new Error("expected a walk-in proposal");
    return { convId, id: String(r.action._id), hash: walkIn.paramsHash };
  }
  const bookingCalls = (b: ReturnType<typeof build>["bookings"]) => b.createBooking.mock.calls.length + b.listBookings.mock.calls.length + b.closeBookingRequest.mock.calls.length;

  it("approving it through the booking route, with its real hash, finds nothing: no claim, no booking call, still proposed", async () => {
    const { app, bookings } = build();
    const w = await walkInProposal(app);
    const res = await approve(app, w.convId, w.id, w.hash);
    expect([res.status, res.body.code]).toEqual([404, "NOT_FOUND"]);
    expect(bookingCalls(bookings)).toBe(0);
    const doc = (await row(w.id))!;
    expect(doc).toMatchObject({ status: "proposed", live: true });
    expect(doc.claim).toBeUndefined();
    expect(doc.history).toHaveLength(1);
  });

  it("rejecting it through the booking route finds nothing and changes nothing", async () => {
    const { app } = build();
    const w = await walkInProposal(app);
    const res = await reject(app, w.convId, w.id);
    expect([res.status, res.body.code]).toEqual([404, "NOT_FOUND"]);
    expect((await row(w.id))!.status).toBe("proposed");
  });

  it("reading the conversation lists both kinds, newest first, and leaves the walk-in action alone (no booking call, no change)", async () => {
    const { app, bookings } = build();
    const first = await proposed(app); // a booking proposal in its own conversation, then finished
    await reject(app, first.convId, first.action.id);
    const r = await actions.create(DRIVER_ID, first.convId, {
      kind: "walk_in",
      params: walkIn.params,
      paramsHash: walkIn.paramsHash,
      expiresAt: new Date(Date.now() + 300_000),
      retainUntil: new Date(Date.now() + 86_400_000),
    });
    expect(r.kind).toBe("created");
    const res = await request(app).get(`/conversations/${first.convId}`).set(as(DRIVER_ID));
    expect(res.status).toBe(200);
    expect(res.body.data.actions.map((a: { id: string; kind: string; status: string }) => [a.kind, a.status])).toEqual([
      ["walk_in", "proposed"],
      ["booking", "rejected"],
    ]);
    expect(res.body.data.actions[1].id).toBe(first.action.id);
    expect(bookingCalls(bookings)).toBe(0);
  });

  it("a walk-in whose outcome is unknown is not reconciled with the booking calls when the conversation is read", async () => {
    const { app, bookings } = build();
    const w = await walkInProposal(app);
    await actions.claim(DRIVER_ID, w.convId, w.id, w.hash, "r-held", new Date(), 60_000, "walk_in");
    await actions.finish(DRIVER_ID, w.id, "r-held", "outcome_unknown", { failure: { stage: "after_unknown", code: "TIMEOUT" } });
    for (let i = 0; i < 3; i++) expect((await request(app).get(`/conversations/${w.convId}`).set(as(DRIVER_ID))).status).toBe(200);
    expect(bookingCalls(bookings)).toBe(0);
    expect((await row(w.id))!.status).toBe("outcome_unknown");
  });

  it("another driver gets the same 404 as for any action that is not theirs", async () => {
    const { app } = build();
    const w = await walkInProposal(app);
    expect((await approve(app, w.convId, w.id, w.hash, OTHER_DRIVER_ID)).status).toBe(404);
    expect((await reject(app, w.convId, w.id, OTHER_DRIVER_ID)).status).toBe(404);
    expect((await row(w.id))!.status).toBe("proposed");
  });

  it("deleting the conversation cancels a walk-in proposal, and is refused while a walk-in is being approved (as for a booking)", async () => {
    const { app } = build();
    const open = await walkInProposal(app);
    expect((await request(app).delete(`/conversations/${open.convId}`).set(as(DRIVER_ID))).status).toBe(204);
    const busy = await walkInProposal(app);
    await actions.claim(DRIVER_ID, busy.convId, busy.id, busy.hash, "r-held", new Date(), 60_000, "walk_in");
    const refused = await request(app).delete(`/conversations/${busy.convId}`).set(as(DRIVER_ID));
    expect([refused.status, refused.body.code]).toEqual([409, "ACTION_IN_PROGRESS"]);
    expect((await row(busy.id))!.status).toBe("approving");
  });
});
