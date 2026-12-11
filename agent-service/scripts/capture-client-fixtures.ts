/*
 * Captures real agent-service HTTP responses as fixtures for the client's tests.
 *
 *   cd agent-service
 *   mongod --port 27018 --dbpath <a throwaway folder>      # once, in another terminal
 *   npm run fixtures:capture
 *
 * Writes client/src/modules/agent/services/fixtures/*.json (and replaces the .json files already there). Nothing here is
 * hand-written response data: the real express app, driver authentication, conversation service, orchestrator, tools, card
 * builder and DTO mappers run over real HTTP. Only the two outside systems are replaced, deterministically:
 *   - the language model: a scripted one that picks the tools and says one fixed sentence;
 *   - EV Spot's data API: the agent test suite's fake data (three stations, one car).
 * Conversation ids and timestamps come from the real run, so they differ each time; the tests do not depend on them. So that a
 * re-run does not rewrite every file for that alone, a fixture is only rewritten when its response changed in substance
 * (anything other than ids, timestamps, hashes and timings: see sameContract); otherwise the file already there is kept.
 *
 * Safety. This script drops the database it uses, so it refuses to run unless that database is:
 *   - on this machine,
 *   - named evspot_agent_<something>_test (never evspot, never evspot_agent, never a production name),
 *   - not the database in the MONGODB_URI of the environment it was started in.
 * It never reads MONGODB_URI to decide where to connect: the target is FIXTURE_CAPTURE_MONGODB_URI, or the default below
 * (a throwaway server on port 27018). It also refuses NODE_ENV=production, and uses no real accounts or credentials: the
 * driver, token and EV Spot server are made-up stand-ins.
 */
import { existsSync, mkdirSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { fileURLToPath } from "node:url";

const DEFAULT_TARGET = "mongodb://127.0.0.1:27018/evspot_agent_fixturecapture_test";
const OUT = fileURLToPath(new URL("../../client/src/modules/agent/services/fixtures/", import.meta.url));
const CLIENT_AGENT_MODULE = fileURLToPath(new URL("../../client/src/modules/agent/", import.meta.url));

/** The script will not run, and says why. Nothing has been connected to or written. */
export class CaptureRefused extends Error {
  constructor(why: string) {
    super(`fixtures:capture refused to run: ${why}`);
    this.name = "CaptureRefused";
  }
}

function refuse(why: string): never {
  throw new CaptureRefused(why);
}

/**
 * What changes from run to run without the contract changing: object ids (also inside paths), 64-hex hashes, ISO times and
 * measured timings. Replaced by placeholders so two captures can be compared.
 */
function runIndependent(value: unknown): string {
  return JSON.stringify(value)
    .replace(/\b[a-f0-9]{64}\b/g, "<hash>")
    .replace(/\b[a-f0-9]{24}\b/g, "<id>")
    .replace(/\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(\.\d+)?Z/g, "<time>")
    .replace(/"(latencyMs|durationMs)":\d+(\.\d+)?/g, '"$1":<ms>');
}

/** Whether two captures of one exchange say the same thing: identical apart from ids, hashes, times and timings. Pure, so it is tested. */
export function sameContract(a: unknown, b: unknown): boolean {
  return runIndependent(a) === runIndependent(b);
}

/** Every check that must pass before anything is connected to or written. Pure, so it is tested. */
export function checkCaptureSafety(env: Record<string, string | undefined>, assertTestDatabase: (uri: string) => void): string {
  if (env.NODE_ENV === "production") refuse("NODE_ENV is production.");
  const target = env.FIXTURE_CAPTURE_MONGODB_URI ?? DEFAULT_TARGET;
  try {
    // Local host, an agent database name, and a name ending in _test.
    assertTestDatabase(target);
  } catch (e) {
    refuse(`${(e as Error).message} Set FIXTURE_CAPTURE_MONGODB_URI to a throwaway local database such as ${DEFAULT_TARGET}.`);
  }
  const normal = env.MONGODB_URI;
  if (normal && normal.replace(/\/+$/, "") === target.replace(/\/+$/, "")) refuse("the target is the same database as MONGODB_URI.");
  return target;
}

async function main(): Promise<void> {
  // Environment first: the service's config is read once, when it is first imported (so the imports below are dynamic).
  const incoming = { ...process.env };
  if (incoming.NODE_ENV === "production") refuse("NODE_ENV is production.");
  process.env.NODE_ENV = "test";
  process.env.LOG_LEVEL = "silent";
  const { assertTestDatabase } = await import("../src/test/testDatabase.js");
  const target = checkCaptureSafety(incoming, assertTestDatabase);
  process.env.MONGODB_URI = target;
  if (!existsSync(CLIENT_AGENT_MODULE)) refuse(`${CLIENT_AGENT_MODULE} does not exist: run this from the EV Spot repository.`);

  const { default: mongoose } = await import("mongoose");
  const { createApp } = await import("../src/app.js");
  const { AgentDatabase } = await import("../src/shared/config/db.js");
  const { ensureAgentIndexes } = await import("../src/modules/conversation/models/index.js");
  const { Conversation } = await import("../src/modules/conversation/models/conversation.model.js");
  const { ConversationRepository } = await import("../src/modules/conversation/repositories/conversation.repository.js");
  const { MessageRepository } = await import("../src/modules/conversation/repositories/message.repository.js");
  const { ToolExecutionRepository } = await import("../src/modules/conversation/repositories/toolExecution.repository.js");
  const { PendingActionRepository } = await import("../src/modules/action/repositories/pendingAction.repository.js");
  const { ConversationService } = await import("../src/modules/conversation/services/conversation.service.js");
  const { ProposalService } = await import("../src/modules/action/services/proposal.service.js");
  const { ApprovalService } = await import("../src/modules/action/services/approval.service.js");
  const { ReconcileService } = await import("../src/modules/action/services/reconcile.service.js");
  const { PendingAction } = await import("../src/modules/action/models/pendingAction.model.js");
  const { EvSpotUnavailableError } = await import("../src/modules/evspot/errors.js");
  const { Orchestrator } = await import("../src/modules/agent/orchestration/orchestrator.js");
  const { createDriverTools } = await import("../src/modules/agent/tools/index.js");
  const { DriverAuthService } = await import("../src/modules/auth/services/driverAuth.service.js");
  const { EvSpotClient } = await import("../src/modules/evspot/evspot.client.js");
  const { LlmError } = await import("../src/modules/llm/interfaces/ILlmProvider.js");
  const { startStubServer, meReply, DRIVER_ID, TOKEN } = await import("../src/test/stubServer.js");
  const F = await import("../src/test/fakes.js");
  type LlmChatResponse = import("../src/modules/llm/interfaces/ILlmProvider.js").LlmChatResponse;
  type IEvSpotApi = import("../src/modules/evspot/evspot.api.js").IEvSpotApi;
  type EvSpotBooking = import("../src/modules/evspot/evspot.api.js").EvSpotBooking;
  type CreateBookingRequest = import("../src/modules/evspot/evspot.api.js").CreateBookingRequest;
  const logger = { info() {}, warn() {}, error() {} };

  /* ---------- the two replaced outside systems ---------- */
  const knobs = { truncated: false, unusable: [] as string[], slotTaken: false, tariffPaisePerKwh: 1800, balancePaise: 12_000, next: [] as ("ok" | "timeout_after_commit")[] };
  const evspotApi: IEvSpotApi = {
    listCars: async () => [F.car],
    nearbyStations: async () => ({ limit: 20, truncated: knobs.truncated, stations: [F.STATIONS[F.S1]!.nearby, F.STATIONS[F.S2]!.nearby, F.STATIONS[F.S3]!.nearby] }),
    chargerAvailability: async (_c, ids) => F.availabilityFor(ids.filter((id) => !knobs.unusable.includes(id))),
    // A slot taken since the proposal: EV Spot no longer lists it.
    bookingSlots: async (_c, q) => {
      const list = F.slotsFor(q.stationId, q.date);
      return knobs.slotTaken ? { ...list, chargers: list.chargers.map((c) => ({ ...c, slots: c.slots.slice(1) })) } : list;
    },
    drivingRoute: async () => ({ distanceMeters: 2345, durationSeconds: 421 }),
  };
  /*
   * EV Spot's booking side, as the server behaves: the quote and wallet reads, and POST /bookings with one booking per
   * clientRequestId (replayed after). A timeout after the booking was made gives an unknown outcome, which reading the
   * conversation then reconciles from GET /bookings (the booking carries its key).
   */
  const bookings: EvSpotBooking[] = [];
  const bookingSide = {
    bookingQuote: async () => ({
      batteryKwh: 40,
      socCurrent: 20,
      socTarget: 80,
      energyKwh: 24,
      tariffPaisePerKwh: knobs.tariffPaisePerKwh,
      estimatedCostPaise: 24 * knobs.tariffPaisePerKwh,
      bookingFeePaise: 3000,
      amountPaise: 3000,
      chargerIndex: 0,
      chargerId: "EVS-d1-C1",
    }),
    walletBalance: async () => ({ balancePaise: knobs.balancePaise }),
    listBookings: async () => [...bookings].reverse(),
    createBooking: async (_c: unknown, req: CreateBookingRequest) => {
      const existing = bookings.find((b) => b.clientRequestId === req.clientRequestId);
      if (existing) return { booking: existing, replayed: true };
      const booking: EvSpotBooking = {
        id: `64b00000000000000000b${String(bookings.length + 1).padStart(3, "0")}`,
        reference: `BKG-0000000${bookings.length + 1}`,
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
        tariffPaisePerKwh: knobs.tariffPaisePerKwh,
        bookingFeePaise: 3000,
        estimatedCostPaise: 24 * knobs.tariffPaisePerKwh,
        amountPaise: 3000,
        refundedPaise: 0,
        paymentStatus: "paid",
        status: "pending",
      };
      bookings.push(booking);
      if (knobs.next.shift() === "timeout_after_commit") throw new EvSpotUnavailableError("timeout");
      return { booking, replayed: false };
    },
    closeBookingRequest: async (_c: unknown, key: string) => {
      const b = bookings.find((x) => x.clientRequestId === key);
      return b ? { outcome: "created" as const, booking: b } : { outcome: "closed" as const };
    },
  };
  type Step = Partial<LlmChatResponse> | Error | (() => Promise<Partial<LlmChatResponse>>);
  class ScriptedLlm {
    readonly provider = "scripted";
    readonly model = "scripted-model";
    steps: Step[] = [];
    async chat(): Promise<LlmChatResponse> {
      const s = this.steps.shift();
      if (!s) throw new Error("no scripted response left");
      if (s instanceof Error) throw s;
      const r = typeof s === "function" ? await s() : s;
      return { content: "", toolCalls: [], model: this.model, truncated: false, usage: { promptTokens: 100, replyTokens: 10 }, ...r };
    }
    async health() {
      return { reachable: true, modelAvailable: true, model: this.model };
    }
  }
  const call = (name: string, args: unknown = {}) => ({ name, arguments: args });
  const calls = (...toolCalls: { name: string; arguments: unknown }[]): Step => ({ content: "", toolCalls });
  const says = (content: string): Step => ({ content });

  /* ---------- the real app over real HTTP, on a throwaway database ---------- */
  const database = new AgentDatabase(target);
  await database.connect();
  if (mongoose.connection.name !== new URL(target).pathname.slice(1)) {
    await database.disconnect();
    refuse(`connected to ${mongoose.connection.name}, which is not the database asked for.`);
  }
  await mongoose.connection.dropDatabase(); // only ever the checked throwaway database
  await ensureAgentIndexes();
  const evspot = await startStubServer((r) =>
    /ev_[a-f0-9]{24}_access=/.test(String(r.headers.cookie ?? ""))
      ? meReply(DRIVER_ID, "user", "Asha")
      : { status: 401, body: { success: false, message: "Please sign in.", code: "UNAUTHENTICATED" } },
  );

  async function agent(opts: { rateLimits?: boolean; turnsPerMinute?: number; failLock?: boolean } = {}) {
    const llm = new ScriptedLlm();
    const orchestrator = new Orchestrator(llm, createDriverTools(evspotApi, logger), { maxIterations: 3, maxToolCalls: 4, llmTimeoutMs: 30_000 }, logger);
    // A database failure, to capture the real 500 envelope: taking the turn lock fails.
    class FailingRepository extends ConversationRepository {
      override async acquireTurnLock(): Promise<never> {
        throw new Error("database unavailable (simulated for the fixture)");
      }
    }
    const actionsRepo = new PendingActionRepository();
    const conversationsRepo = opts.failLock ? new FailingRepository() : new ConversationRepository();
    const reads = { ...evspotApi, ...bookingSide };
    const reconciler = new ReconcileService(actionsRepo, { listBookings: bookingSide.listBookings, closeBookingRequest: bookingSide.closeBookingRequest } as never, logger);
    const approvals = new ApprovalService(actionsRepo, conversationsRepo, reads as never, reconciler, logger);
    const proposals = new ProposalService(actionsRepo, conversationsRepo, reads as never, { ttlSeconds: 300, retentionDays: 30 }, logger);
    const conversations = new ConversationService(
      conversationsRepo,
      new MessageRepository(),
      new ToolExecutionRepository(),
      actionsRepo,
      orchestrator,
      evspotApi,
      { retentionDays: 30, historyMessages: 8, turnTimeoutMs: 60_000 },
      logger,
      Date.now,
      approvals,
    );
    const app = createApp({
      driverAuth: new DriverAuthService(new EvSpotClient(evspot.url, 2000), logger),
      readiness: { check: async () => ({ ready: true, checks: {} }) },
      conversations,
      actions: { proposals, approvals },
      turnsPerMinute: opts.turnsPerMinute ?? 10,
      trustProxy: 0,
      rateLimits: opts.rateLimits ?? false,
    });
    const server: Server = createServer(app);
    await new Promise<void>((r) => server.listen(0, "127.0.0.1", r));
    return {
      llm,
      base: `http://127.0.0.1:${(server.address() as AddressInfo).port}`,
      close: () =>
        new Promise<void>((r) => {
          server.closeAllConnections();
          server.close(() => r());
        }),
    };
  }

  // Only the .json files are managed here (README.md and load.ts stay). A file is rewritten only when its response changed in
  // substance; at the end, .json files this run did not produce are removed.
  mkdirSync(OUT, { recursive: true });
  const produced = new Set<string>();

  const log: string[] = [];
  const auth = { cookie: `ev_${DRIVER_ID}_access=${TOKEN}`, "x-session-role": DRIVER_ID };
  async function capture(name: string | null, base: string, method: string, path: string, body?: unknown, opts: { auth?: boolean } = {}) {
    const res = await fetch(base + path, {
      method,
      headers: { "content-type": "application/json", ...(opts.auth === false ? {} : auth) },
      ...(body !== undefined ? { body: JSON.stringify(body) } : {}),
    });
    const text = await res.text();
    const json = text ? JSON.parse(text) : null;
    if (name) {
      // The request is recorded without credentials: only the method, path and body the client sends.
      const fixture = { request: { method, path: `/agent${path}`, ...(body !== undefined ? { body } : {}) }, status: res.status, body: json };
      const file = `${OUT}${name}.json`;
      const kept = existsSync(file) && sameContract(JSON.parse(readFileSync(file, "utf8")), fixture);
      if (!kept) writeFileSync(file, `${JSON.stringify(fixture, null, 2)}\n`);
      produced.add(`${name}.json`);
      log.push(`${name.padEnd(36)} ${res.status} ${kept ? "unchanged (kept)" : "written"}`);
    }
    return { status: res.status, body: json };
  }

  const ctx = { selectedCarId: F.CAR_ID, location: { lat: 9.97, lng: 76.28, accuracyM: 18.5 } };
  const msg = (id: string, text: string, context: unknown = ctx) => ({ text, inputMode: "text", clientMessageId: id, context });

  try {
    const a = await agent();
    const cid: string = (await capture("conversation-create", a.base, "POST", "/conversations", {})).body.data.conversation.id;
    const post = (name: string, id: string, text: string, context?: unknown) => capture(name, a.base, "POST", `/conversations/${cid}/messages`, msg(id, text, context));

    a.llm.steps = [says("Hello! How can I help?")];
    await post("turn-conversational", "fixture-greeting-0001", "Hi there!");
    a.llm.steps = [calls(call("find_compatible_stations", {}))];
    await post("turn-vehicle-required", "fixture-nocar-0001", "Find the nearest charger for my car.", { location: ctx.location });
    a.llm.steps = [calls(call("find_compatible_stations", {}))];
    await post("turn-location-required", "fixture-noloc-0001", "Find the nearest charger for my car.", { selectedCarId: F.CAR_ID });
    a.llm.steps = [calls(call("find_compatible_stations", { sortBy: "nearest" })), says("Here's what I found for your car.")];
    await post("turn-stations", "fixture-stations-0001", "Find charging stations for my car.");
    await capture("turn-stations-replayed", a.base, "POST", `/conversations/${cid}/messages`, msg("fixture-stations-0001", "Find charging stations for my car."));
    a.llm.steps = [calls(call("get_charger_availability", { stations: [2] })), says("Here you go.")];
    await post("turn-availability", "fixture-avail-0001", "Is the second one free right now?");
    a.llm.steps = [calls(call("get_booking_slots", { station: 1, date: "tomorrow" })), says("Here you go.")];
    await post("turn-slots", "fixture-slots-0001", "What slots are free tomorrow at the first one?");
    a.llm.steps = [calls(call("compare_stations", { stations: [1, 2, 3] })), says("Here's the comparison.")];
    await post("turn-comparison", "fixture-compare-0001", "Compare all three of them.");
    // One of the three stations is no longer listed by EV Spot: its row has no name.
    knobs.unusable = [F.S3];
    a.llm.steps = [calls(call("compare_stations", { stations: [1, 2, 3] })), says("Here's the comparison.")];
    await post("turn-comparison-partial", "fixture-compare-0002", "Compare all three of them.");
    knobs.unusable = [];
    a.llm.steps = [calls(call("get_selected_vehicle", {})), says("Here you go.")];
    await post("turn-vehicle", "fixture-vehicle-0001", "What car am I using?");
    knobs.truncated = true;
    a.llm.steps = [calls(call("find_compatible_stations", { maxDistanceKm: 0.5 })), says("Here's what I found for your car.")];
    await post("turn-stations-unmet", "fixture-unmet-0001", "Show me chargers within half a kilometre of me.");
    knobs.truncated = false;
    // A list older than the server's limit: the next reference is answered with a question, with no model call.
    await Conversation.updateOne({ _id: cid }, { $set: { "state.lastResultsAt": new Date(Date.now() - 31 * 60_000) } });
    await post("turn-clarification-stale", "fixture-stale-0001", "Is the first one free right now?");
    a.llm.steps = [calls(call("find_compatible_stations", { sortBy: "cheapest" })), says("Here you go.")];
    await post("turn-stations-cheapest", "fixture-cheap-0001", "Now find the cheapest charger.");

    // The station selected on the map: an id selects it, an explicit null clears it, and "the selected one" then has nothing to mean.
    a.llm.steps = [calls(call("get_charger_availability", { stations: ["selected"] })), says("Here you go.")];
    await post("turn-station-selected", "fixture-select-0001", "Check the chargers at the selected station.", { ...ctx, selectedStationId: F.S2 });
    a.llm.steps = [says("Hello! How can I help?")];
    await post("turn-station-deselected", "fixture-deselect-0001", "Hello there!", { ...ctx, selectedStationId: null });
    await post("turn-selected-after-deselect", "fixture-deselect-0002", "Check the chargers at the selected station.", { ...ctx, selectedStationId: null });

    await capture("conversation-get", a.base, "GET", `/conversations/${cid}`);
    await capture("conversation-list", a.base, "GET", "/conversations?limit=20");

    // Errors, as the real service answers them.
    await post("error-validation-empty", "fixture-empty-0001", "   ");
    await post("error-bad-client-id", "x", "Find charging stations for my car.");
    await post("error-bad-station-id", "fixture-badstation-0001", "Hello there!", { ...ctx, selectedStationId: "Marine Drive Hub" });
    await capture("error-unauthenticated", a.base, "GET", "/conversations", undefined, { auth: false });
    await capture("error-not-found", a.base, "GET", "/conversations/64b0000000000000000000ee");

    const closed: string = (await capture(null, a.base, "POST", "/conversations", {})).body.data.conversation.id;
    await Conversation.updateOne({ _id: closed }, { $set: { status: "closed" } });
    await capture("error-conversation-closed", a.base, "POST", `/conversations/${closed}/messages`, msg("fixture-closed-0001", "Find the nearest charger for my car."));

    const busy: string = (await capture(null, a.base, "POST", "/conversations", {})).body.data.conversation.id;
    a.llm.steps = [async () => (await new Promise((r) => setTimeout(r, 600)), { content: "Hello! How can I help?" })];
    const first = fetch(`${a.base}/conversations/${busy}/messages`, {
      method: "POST",
      headers: { "content-type": "application/json", ...auth },
      body: JSON.stringify(msg("fixture-busy-0001", "Hi there!")),
    });
    await new Promise((r) => setTimeout(r, 150));
    await capture("error-conversation-busy", a.base, "POST", `/conversations/${busy}/messages`, msg("fixture-busy-0002", "Hello again!"));
    await first;

    /* ---------- booking requests (Phase 5d routes): every state the booking card shows ---------- */
    const bk: string = (await capture(null, a.base, "POST", "/conversations", {})).body.data.conversation.id;
    const proposal = { stationId: F.S1, chargerIndex: 0, startsAt: "2026-12-11T09:30:00.000Z", slotDate: "2026-12-11", socCurrent: 20, socTarget: 80, selectedCarId: F.CAR_ID };
    const propose = async (name: string | null, conv = bk, body: unknown = proposal) => (await capture(name, a.base, "POST", `/conversations/${conv}/booking-proposals`, body)).body.data?.action;
    const approve = (name: string | null, act: { id: string; paramsHash: string }, conv = bk, hash = act.paramsHash) =>
      capture(name, a.base, "POST", `/conversations/${conv}/actions/${act.id}/approve`, { paramsHash: hash });

    const ok = await propose("action-propose");
    await approve("action-approve", ok);
    await approve("action-approve-replayed", ok);
    const rejected = await propose(null);
    await capture("action-reject", a.base, "POST", `/conversations/${bk}/actions/${rejected.id}/reject`, {});
    await approve("error-action-not-pending", rejected);
    const changed = await propose(null);
    await approve("error-action-changed", changed, bk, "0".repeat(64));
    // The wallet no longer covers the fee: checked again before anything is sent.
    knobs.balancePaise = 1000;
    const poor = await propose("action-propose-low-balance");
    await approve("action-approve-insufficient", poor);
    knobs.balancePaise = 12_000;
    const taken = await propose(null);
    knobs.slotTaken = true;
    await approve("action-approve-slot-taken", taken);
    await propose("error-slot-unavailable");
    knobs.slotTaken = false;
    const repriced = await propose(null);
    knobs.tariffPaisePerKwh = 2000;
    await approve("action-approve-details-changed", repriced);
    knobs.tariffPaisePerKwh = 1800;
    await propose("error-proposal-validation", bk, { ...proposal, socCurrent: 80, socTarget: 60 });
    // The answer is lost after EV Spot made the booking: unknown, then reading the conversation finds it by its key.
    const lost = await propose(null);
    knobs.next = ["timeout_after_commit"];
    await approve("action-approve-unknown", lost);
    await capture("conversation-get-actions", a.base, "GET", `/conversations/${bk}`);

    // A request replaced by a newer one, and one past its approval deadline, as reading the conversation shows them.
    const bk2: string = (await capture(null, a.base, "POST", "/conversations", {})).body.data.conversation.id;
    await propose(null, bk2);
    const late = await propose(null, bk2, { ...proposal, socTarget: 90 });
    await PendingAction.updateOne({ _id: late.id }, { $set: { expiresAt: new Date(Date.now() - 1000) } });
    await capture("conversation-get-superseded-expired", a.base, "GET", `/conversations/${bk2}`);

    const del: string = (await capture(null, a.base, "POST", "/conversations", {})).body.data.conversation.id;
    await capture("conversation-delete", a.base, "DELETE", `/conversations/${del}`);
    await a.close();

    const down = await agent();
    const downId: string = (await capture(null, down.base, "POST", "/conversations", {})).body.data.conversation.id;
    down.llm.steps = [new LlmError("unavailable", "The model server could not be reached.")];
    await capture("error-llm-unavailable", down.base, "POST", `/conversations/${downId}/messages`, msg("fixture-down-0001", "Find the nearest charger for my car."));
    await down.close();

    const limited = await agent({ rateLimits: true, turnsPerMinute: 1 });
    const limitedId: string = (await capture(null, limited.base, "POST", "/conversations", {})).body.data.conversation.id;
    limited.llm.steps = [says("Hello! How can I help?"), says("Hello! How can I help?")];
    await capture(null, limited.base, "POST", `/conversations/${limitedId}/messages`, msg("fixture-rate-0001", "Hi there!"));
    await capture("error-rate-limited", limited.base, "POST", `/conversations/${limitedId}/messages`, msg("fixture-rate-0002", "Hi again!"));
    await limited.close();

    const broken = await agent({ failLock: true });
    const brokenId: string = (await capture(null, broken.base, "POST", "/conversations", {})).body.data.conversation.id;
    await capture("error-internal", broken.base, "POST", `/conversations/${brokenId}/messages`, msg("fixture-internal-0001", "Find the nearest charger for my car."));
    await broken.close();

    const removed = readdirSync(OUT).filter((f) => f.endsWith(".json") && !produced.has(f));
    for (const f of removed) rmSync(`${OUT}${f}`);
    console.log(`${log.length} fixtures captured in ${OUT}\n${log.join("\n")}${removed.length ? `\nremoved (no longer captured): ${removed.join(", ")}` : ""}`);
  } finally {
    await evspot.close();
    await mongoose.connection.dropDatabase();
    await database.disconnect();
  }
}

// Run only when started directly (the safety check is imported by its test).
if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) {
  main().catch((e) => {
    console.error(e instanceof CaptureRefused ? e.message : e);
    process.exit(1);
  });
}
