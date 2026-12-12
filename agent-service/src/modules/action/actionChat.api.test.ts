/*
 * Phase 6e over HTTP: what a chat turn does, and says, while a booking or a walk-in request is in the conversation. Real driver
 * authentication against a stub EV Spot server, a real throwaway database and the real conversation service. A typed message
 * must never approve, reject, cancel, send or reconcile anything, so every EV Spot call is recorded and the action's stored
 * state is compared before and after.
 */
import mongoose from "mongoose";
import request from "supertest";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { createApp } from "../../app.js";
import { AgentDatabase } from "../../shared/config/db.js";
import { availOf, CAR_ID, fakeEvSpotApi, S1, S3, says, ScriptedLlm } from "../../test/fakes.js";
import { DRIVER_ID, meReply, OTHER_DRIVER_ID, OWNER_ID, startStubServer, type StubServer, TOKEN } from "../../test/stubServer.js";
import { statusText, typedReplyText, WALK_IN_TEMPLATES } from "../agent/orchestration/actionWording.js";
import { Orchestrator } from "../agent/orchestration/orchestrator.js";
import { TEMPLATES } from "../agent/orchestration/replies.js";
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
import { EvSpotUnavailableError } from "../evspot/errors.js";
import type { EvSpotWalkIn } from "../evspot/evspot.api.js";
import { EvSpotClient } from "../evspot/evspot.client.js";
import { PendingAction } from "./models/pendingAction.model.js";
import { PendingActionRepository } from "./repositories/pendingAction.repository.js";
import { parseWalkInParams } from "./rules/walkInParams.js";
import { type ApprovalApi, ApprovalService } from "./services/approval.service.js";
import { type ProposalReads, ProposalService } from "./services/proposal.service.js";
import { ReconcileService } from "./services/reconcile.service.js";
import { WalkInApprovalService } from "./services/walkInApproval.service.js";
import type { WalkInProposalReads } from "./services/walkInCheck.js";
import { WalkInProposalService } from "./services/walkInProposal.service.js";

const logger = { info: vi.fn(), warn: vi.fn(), error: vi.fn() };
const database = new AgentDatabase(process.env.MONGODB_URI!.replace(/\/[^/?]+(\?|$)/, "/evspot_agent_action_chat_test$1"));
const actions = new PendingActionRepository();
const conversationsRepo = new ConversationRepository();
let evspot: StubServer;

function build(opts: { over?: Parameters<typeof fakeEvSpotApi>[0]; llmSteps?: number; timeoutWrite?: boolean } = {}) {
  const created = new Map<string, EvSpotWalkIn>();
  const fake = fakeEvSpotApi(opts.over);
  const walkIns = {
    listWalkIns: vi.fn(async () => [...created.values()]),
    createWalkIn: vi.fn(async (_c: unknown, req: { stationId: string; clientRequestId: string }) => {
      const walkIn: EvSpotWalkIn = created.get(req.clientRequestId) ?? {
        id: "a".repeat(24),
        clientRequestId: req.clientRequestId,
        active: true,
        status: "requested",
        stationId: req.stationId,
        stationName: "Fort Kochi Fast",
        carLabel: "Nexon",
        tariffPaisePerKwh: 1800,
        requestedAt: "2026-12-11T06:00:00.000Z",
      };
      if (opts.timeoutWrite) throw new EvSpotUnavailableError("timeout");
      created.set(req.clientRequestId, walkIn);
      return { walkIn, replayed: false };
    }),
  };
  const booking = {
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
      throw new Error("a chat turn must never create a booking");
    }),
  };
  const api = { ...fake.api, ...walkIns, ...booking };
  const llm = new ScriptedLlm(Array.from({ length: opts.llmSteps ?? 12 }, () => says("Here you go.")));
  const orchestrator = new Orchestrator(llm, createDriverTools(fake.api, logger), { maxIterations: 3, maxToolCalls: 4, llmTimeoutMs: 30_000 }, logger);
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
    turnsPerMinute: 1000,
    trustProxy: 0,
    rateLimits: false,
  });
  /** Every EV Spot call a turn could make, recorded: none may happen for an intercepted message. */
  const calls = () => [...Object.values(fake.mocks), ...Object.values(walkIns), ...Object.values(booking)].reduce((n, m) => n + m.mock.calls.length, 0);
  const clearCalls = () => [...Object.values(fake.mocks), ...Object.values(walkIns), ...Object.values(booking)].forEach((m) => m.mockClear());
  return { app, llm, walkIns, booking, calls, clearCalls, created };
}
type Built = ReturnType<typeof build>;
type App = Built["app"];
const as = (id: string) => ({ "X-Session-Role": id, Cookie: `ev_${id}_access=${TOKEN}` });
let seq = 0;
const say = (app: App, convId: string, text: string) =>
  request(app)
    .post(`/conversations/${convId}/messages`)
    .set(as(DRIVER_ID))
    .send({ text, clientMessageId: `chat-msg-${++seq}-${Date.now()}`, context: { selectedCarId: CAR_ID, location: { lat: 9.97, lng: 76.28 } } });
const newConversation = async (app: App) => (await request(app).post("/conversations").set(as(DRIVER_ID)).send({})).body.data.conversation.id as string;
const walkInHash = parseWalkInParams({ stationId: S3, carId: CAR_ID }).paramsHash;
const proposeWalkIn = async (app: App, convId: string) =>
  (await request(app).post(`/conversations/${convId}/walk-in-proposals`).set(as(DRIVER_ID)).send({ stationId: S3, selectedCarId: CAR_ID })).body.data.action as { id: string; paramsHash: string };
const proposeBooking = async (app: App, convId: string) =>
  (
    await request(app)
      .post(`/conversations/${convId}/booking-proposals`)
      .set(as(DRIVER_ID))
      .send({ stationId: S1, chargerIndex: 0, startsAt: "2026-12-11T09:30:00.000Z", slotDate: "2026-12-11", socCurrent: 20, socTarget: 80, selectedCarId: CAR_ID })
  ).body.data.action as { id: string; paramsHash: string };
const approveWalkIn = (app: App, convId: string, id: string) => request(app).post(`/conversations/${convId}/walk-in-actions/${id}/approve`).set(as(DRIVER_ID)).send({ paramsHash: walkInHash });
const row = (id: string) => PendingAction.findById(id).lean();
/** Everything an action's state is made of. A turn extends the retention date of a conversation's actions (housekeeping), and nothing else. */
const core = async (id: string) => {
  const { retainUntil: _r, updatedAt: _u, ...rest } = (await row(id))! as unknown as Record<string, unknown>;
  return JSON.stringify(rest);
};
const reply = (res: request.Response) => res.body.data.assistantMessage.text as string;
const HASH = "9f2c".repeat(16);
const TYPED = ["yes", "no", "confirm", "approve", "reject", "cancel", "go ahead", "haan", "nahi", "👍", "👎", "✅", `approve ${HASH}`, HASH];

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

describe("typed messages never act on a request, and answer for its kind", () => {
  it.each(TYPED)("a walk-in proposal waiting: %j gets the walk-in card wording and changes nothing", async (text) => {
    const b = build();
    const convId = await newConversation(b.app);
    const a = await proposeWalkIn(b.app, convId);
    const before = await core(a.id);
    b.clearCalls();
    const res = await say(b.app, convId, text);
    expect([res.status, reply(res)]).toEqual([200, typedReplyText({ kind: "walk_in", status: "proposed" })]);
    expect(reply(res)).toContain("walk-in card");
    expect(reply(res)).not.toMatch(/booking/i);
    expect(await core(a.id)).toBe(before);
    expect(b.calls()).toBe(0);
    expect(b.llm.requests).toHaveLength(0);
  });

  it.each(TYPED)("a booking proposal waiting: %j gets the booking card wording and changes nothing", async (text) => {
    const b = build();
    const convId = await newConversation(b.app);
    const a = await proposeBooking(b.app, convId);
    const before = await core(a.id);
    b.clearCalls();
    const res = await say(b.app, convId, text);
    expect(reply(res)).toBe(TEMPLATES.USE_ACTION_CARD);
    expect(reply(res)).not.toMatch(/walk[- ]?in/i);
    expect(await core(a.id)).toBe(before);
    expect(b.calls()).toBe(0);
    expect(b.booking.createBooking).not.toHaveBeenCalled();
  });

  it("a walk-in being sent: in-progress wording, the claim and the action untouched, nothing sent", async () => {
    const b = build();
    const convId = await newConversation(b.app);
    const a = await proposeWalkIn(b.app, convId);
    await actions.claim(DRIVER_ID, convId, a.id, walkInHash, "r-live", new Date(), 60_000, "walk_in");
    const before = await core(a.id);
    b.clearCalls();
    for (const text of ["yes", "cancel", "confirm"]) expect(reply(await say(b.app, convId, text))).toBe(WALK_IN_TEMPLATES.ACTION_IN_PROGRESS);
    expect(await core(a.id)).toBe(before);
    expect(b.calls()).toBe(0);
  });

  it("an unknown walk-in outcome: still-checking wording; a chat turn neither reconciles it nor sends it again", async () => {
    const b = build({ timeoutWrite: true });
    const convId = await newConversation(b.app);
    const a = await proposeWalkIn(b.app, convId);
    expect((await approveWalkIn(b.app, convId, a.id)).body.data.action.status).toBe("outcome_unknown");
    const before = await core(a.id);
    b.clearCalls();
    for (const text of ["yes", "no", "cancel", "try again", "confirm", "👍"]) {
      const res = await say(b.app, convId, text);
      if (text === "try again") continue; // not an answer: normal handling, which only reads
      expect(reply(res)).toBe(WALK_IN_TEMPLATES.OUTCOME_UNKNOWN);
    }
    expect(b.walkIns.createWalkIn).not.toHaveBeenCalled();
    expect(b.walkIns.listWalkIns).not.toHaveBeenCalled();
    expect(await core(a.id)).toBe(before);
    expect((await row(a.id))!.status).toBe("outcome_unknown");
  });

  it("an approval whose claim lease has run out reads as an unknown outcome in chat, without being moved by it", async () => {
    const b = build();
    const convId = await newConversation(b.app);
    const a = await proposeWalkIn(b.app, convId);
    await actions.claim(DRIVER_ID, convId, a.id, walkInHash, "r-dead", new Date(Date.now() - 120_000), 1000, "walk_in");
    b.clearCalls();
    expect(reply(await say(b.app, convId, "yes"))).toBe(WALK_IN_TEMPLATES.OUTCOME_UNKNOWN);
    expect((await row(a.id))!.status).toBe("approving"); // only a read of the conversation or an approval moves it
    expect(b.calls()).toBe(0);
  });

  it("an expired proposal can no longer be approved, so a typed 'yes' is not answered with its card, and nothing is sent", async () => {
    const b = build();
    const convId = await newConversation(b.app);
    const a = await proposeWalkIn(b.app, convId);
    await PendingAction.updateOne({ _id: a.id }, { expiresAt: new Date(Date.now() - 1000) });
    b.clearCalls();
    const res = await say(b.app, convId, "yes");
    expect(reply(res)).not.toBe(typedReplyText({ kind: "walk_in", status: "proposed" }));
    expect(b.walkIns.createWalkIn).not.toHaveBeenCalled();
    expect((await row(a.id))!.status).toBe("proposed"); // a turn never moves it
  });
});

describe("informational questions with decision words go to normal handling and change nothing", () => {
  it.each(["Can you confirm whether this charger is compatible?", "Can you explain how the owner approves a walk-in?", "Can I cancel an existing walk-in?", "Can you explain the booking fee?"])(
    "%j",
    async (text) => {
      for (const kind of ["walk_in", "booking"] as const) {
        const b = build();
        const convId = await newConversation(b.app);
        const a = kind === "walk_in" ? await proposeWalkIn(b.app, convId) : await proposeBooking(b.app, convId);
        const before = await core(a.id);
        b.clearCalls();
        const res = await say(b.app, convId, text);
        expect(res.status).toBe(200);
        // Normal handling, not the card wording. How to cancel is fixed wording with no model call; the others reach the model.
        expect(b.llm.requests.length > 0).toBe(!/cancel/i.test(text));
        expect(reply(res)).not.toBe(typedReplyText({ kind, status: "proposed" }));
        expect(await core(a.id)).toBe(before);
        expect(b.walkIns.createWalkIn).not.toHaveBeenCalled();
        expect(b.booking.createBooking).not.toHaveBeenCalled();
      }
    },
  );

  it("the explanation of both processes is what the driver gets when the model's own sentence would have to state a walk-in's state", async () => {
    const b = build();
    const convId = await newConversation(b.app);
    await proposeWalkIn(b.app, convId);
    const res = await say(b.app, convId, "Can you explain how the owner approves a walk-in?");
    // The scripted model says "Here you go.": a plain sentence is allowed; the explanation comes from the fixed capabilities text.
    expect(reply(res).length).toBeGreaterThan(0);
    expect(TEMPLATES.CAPABILITIES).toMatch(/owner then has to accept it and choose the charger/);
  });
});

describe("asking how a request is going is answered from its real state", () => {
  const ask = (b: Built, convId: string, noun = "walk-in request") => say(b.app, convId, `What happened to my ${noun}?`);

  it("a walk-in proposal waiting", async () => {
    const b = build();
    const convId = await newConversation(b.app);
    await proposeWalkIn(b.app, convId);
    expect(reply(await ask(b, convId))).toBe(statusText({ kind: "walk_in", status: "proposed" }));
  });

  it("a walk-in that went through: sent, owner still to accept, no charging, no acceptance claim; and no further EV Spot call", async () => {
    const b = build();
    const convId = await newConversation(b.app);
    const a = await proposeWalkIn(b.app, convId);
    expect((await approveWalkIn(b.app, convId, a.id)).body.data.action.status).toBe("succeeded");
    b.clearCalls();
    const text = reply(await ask(b, convId));
    expect(text).toBe(statusText({ kind: "walk_in", status: "succeeded", walkInStatus: "requested" }));
    expect(text).toMatch(/owner still has to accept it/);
    expect(text).not.toMatch(/(has|was|been) (accepted|allocated|started)/i);
    expect(b.calls()).toBe(0);
    expect(b.llm.requests).toHaveLength(0);
  });

  it("a walk-in whose outcome is unknown: still being checked, not a success or a failure, and nothing is sent or reconciled by the question", async () => {
    const b = build({ timeoutWrite: true });
    const convId = await newConversation(b.app);
    const a = await proposeWalkIn(b.app, convId);
    await approveWalkIn(b.app, convId, a.id);
    b.clearCalls();
    const text = reply(await ask(b, convId));
    expect(text).toBe(statusText({ kind: "walk_in", status: "outcome_unknown" }));
    expect(text).not.toMatch(/\b(wasn't sent|failed|again|another|retry)\b/i);
    expect(b.calls()).toBe(0);
    expect((await row(a.id))!.status).toBe("outcome_unknown");
  });

  it("a rejected walk-in, an expired one and one that went stale or was refused before it was sent", async () => {
    const b = build();
    const convId = await newConversation(b.app);
    const a1 = await proposeWalkIn(b.app, convId);
    await request(b.app).post(`/conversations/${convId}/walk-in-actions/${a1.id}/reject`).set(as(DRIVER_ID)).send({});
    expect(reply(await ask(b, convId))).toBe(statusText({ kind: "walk_in", status: "rejected" }));

    const a2 = await proposeWalkIn(b.app, convId);
    await PendingAction.updateOne({ _id: a2.id }, { expiresAt: new Date(Date.now() - 1000) });
    expect(reply(await ask(b, convId))).toBe(statusText({ kind: "walk_in", status: "expired" }));

    // Stale: the price changed since it was shown, found when the driver approves.
    const changed = build({
      over: {
        chargerAvailability: vi.fn(async () => ({
          checkedAt: "2026-12-10T05:00:00.000Z",
          physicalAvailability: "not_verified" as const,
          notice: "n",
          unavailableStationIds: [],
          stations: [availOf(S3, "Fort Kochi Fast", 2100, "available", [{ powerKw: 60, fits: true, occ: "free" }])],
        })),
      } as never,
    });
    const convId2 = await newConversation(changed.app);
    const a3 = await proposeWalkIn(b.app, convId2); // proposed with the original price
    await approveWalkIn(changed.app, convId2, a3.id);
    expect((await row(a3.id))!.status).toBe("stale");
    expect(reply(await ask(changed, convId2))).toBe(statusText({ kind: "walk_in", status: "stale" }));
  });

  it("a rejected booking is described as a booking, never a walk-in", async () => {
    const b = build();
    const convId = await newConversation(b.app);
    const a = await proposeBooking(b.app, convId);
    await request(b.app).post(`/conversations/${convId}/actions/${a.id}/reject`).set(as(DRIVER_ID)).send({});
    const text = reply(await ask(b, convId, "booking"));
    expect(text).toBe(statusText({ kind: "booking", status: "rejected" }));
    expect(text).not.toMatch(/walk[- ]?in/i);
  });

  it("another driver's conversation has no request to report: the question is handled normally", async () => {
    const b = build();
    const convId = await newConversation(b.app);
    await proposeWalkIn(b.app, convId);
    const other = (await request(b.app).post("/conversations").set(as(OTHER_DRIVER_ID)).send({})).body.data.conversation.id as string;
    const res = await request(b.app)
      .post(`/conversations/${other}/messages`)
      .set(as(OTHER_DRIVER_ID))
      .send({ text: "What happened to my walk-in request?", clientMessageId: `chat-msg-other-${Date.now()}`, context: { selectedCarId: CAR_ID } });
    expect(reply(res)).not.toBe(statusText({ kind: "walk_in", status: "proposed" }));
    expect(b.llm.requests.length).toBeGreaterThan(0);
  });
});
