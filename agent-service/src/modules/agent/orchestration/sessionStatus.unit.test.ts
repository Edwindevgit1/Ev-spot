/*
 * Phase 7c, scripted (no model): the agent reads the driver's own payment and charging status from EV Spot and words it from the
 * server's values only. Every turn here runs through the real orchestrator with a model that would fail the test if it were called.
 */
import { describe, expect, it, vi } from "vitest";
import { TEMPLATES } from "./replies.js";
import { CAR_ID, driverSession, fakeEvSpotApi, says, ScriptedLlm } from "../../../test/fakes.js";
import type { UpstreamCredentials } from "../../auth/session/UpstreamCredentials.js";
import { EvSpotApiError, EvSpotUnavailableError } from "../../evspot/errors.js";
import type { EvSpotBooking, EvSpotChargingInfo, EvSpotPaymentInfo, EvSpotWalkIn } from "../../evspot/evspot.api.js";
import { checkGrounding } from "../evaluation/grounding.js";
import { createDriverTools } from "../tools/index.js";
import { MODEL_TOOLS } from "./catalog.js";
import { guardModelSentence, internalDetail } from "./groundingGuard.js";
import { sessionStatusQuestion } from "./intent.js";
import { Orchestrator, TurnAbort, type TurnInput } from "./orchestrator.js";
import { SessionStatusReader, type SessionStatusSource } from "./sessionStatusReader.js";
import { instantIst, SESSION_TEMPLATES } from "./sessionStatusWording.js";

const logger = { info: vi.fn(), warn: vi.fn(), error: vi.fn() };
const LIMITS = { maxIterations: 3, maxToolCalls: 4, llmTimeoutMs: 30_000 };

const pay = (over: Partial<EvSpotPaymentInfo> = {}): EvSpotPaymentInfo => ({ status: "unpaid", amountDuePaise: 12_000, amountPaidPaise: 12_000, revision: 0, amountBasis: "owner_entered", ...over });
const chg = (over: Partial<EvSpotChargingInfo> = {}): EvSpotChargingInfo => ({ state: "not_started", ...over });
const STARTED = "2026-12-11T05:00:00.000Z"; // 10:30 India time
const FINISHED = "2026-12-11T06:00:00.000Z"; // 11:30 India time

const booking = (over: Partial<EvSpotBooking> = {}): EvSpotBooking => ({
  id: "64b0000000000000000000b1",
  reference: "BK-1001",
  stationId: "64b0000000000000000000d1",
  stationName: "Marine Drive Hub",
  startsAt: "2026-12-11T04:30:00.000Z",
  endsAt: "2026-12-11T05:30:00.000Z",
  bookedAt: "2026-12-10T09:00:00.000Z",
  socCurrent: 20,
  socTarget: 80,
  energyKwh: 10,
  tariffPaisePerKwh: 1200,
  bookingFeePaise: 5000,
  estimatedCostPaise: 17_000,
  amountPaise: 5000,
  refundedPaise: 0,
  paymentStatus: "paid",
  status: "awaiting_payment",
  ...over,
});
const walkIn = (over: Partial<EvSpotWalkIn> = {}): EvSpotWalkIn => ({
  id: "64b0000000000000000000a1",
  active: true,
  status: "awaiting_payment",
  stationId: "64b0000000000000000000d2",
  stationName: "Kaloor Budget",
  carLabel: "Nexon",
  tariffPaisePerKwh: 1200,
  requestedAt: "2026-12-11T04:00:00.000Z",
  ...over,
});

function setup(sessions: { bookings?: EvSpotBooking[] | Error; walkIns?: EvSpotWalkIn[] | Error } = {}, opts: { reader?: boolean } = {}) {
  const source = {
    bookings: vi.fn(async (_creds: UpstreamCredentials, _requestId?: string) => {
      if (sessions.bookings instanceof Error) throw sessions.bookings;
      return sessions.bookings ?? [];
    }),
    walkIns: vi.fn(async (_creds: UpstreamCredentials, _requestId?: string) => {
      if (sessions.walkIns instanceof Error) throw sessions.walkIns;
      return sessions.walkIns ?? [];
    }),
  } satisfies SessionStatusSource;
  const llm = new ScriptedLlm([]); // an empty script: a model call would fail the turn
  const fake = fakeEvSpotApi();
  const orchestrator = new Orchestrator(llm, createDriverTools(fake.api, logger), LIMITS, logger, Date.now, opts.reader === false ? undefined : new SessionStatusReader(source, logger));
  return { source, llm, orchestrator };
}
const input = (userText: string, over: Partial<TurnInput> = {}): TurnInput => ({
  driver: driverSession(),
  requestId: "rid-7c",
  userText,
  context: { selectedCarId: CAR_ID },
  state: { lastResults: [] },
  history: [],
  deadline: Date.now() + 60_000,
  ...over,
});
const ask = async (userText: string, sessions: Parameters<typeof setup>[0], over: Partial<TurnInput> = {}) => {
  const s = setup(sessions);
  const r = await s.orchestrator.run(input(userText, over));
  return { ...s, r, text: r.text };
};
const lines = (t: string) => t.split("\n");

describe("the status questions are answered from EV Spot, without the model", () => {
  const QUESTIONS = [
    "Has my payment gone through?",
    "How much do I still owe?",
    "Has charging started?",
    "What charge level did the owner enter?",
    "How much energy was delivered?",
    "Why does it say written off?",
    "Can you check my booking status?",
  ];
  for (const q of QUESTIONS) {
    it(`"${q}" reads the driver's own sessions once and never calls the model`, async () => {
      const { r, llm, source } = await ask(q, { bookings: [booking({ payment: pay(), charging: chg() })], walkIns: [walkIn({ payment: pay(), charging: chg() })] });
      expect(r.meta.preRouted).toBe("session_status");
      expect(llm.requests).toHaveLength(0);
      expect(r.meta.llmCalls).toBe(0);
      expect(r.executed.map((e) => e.tool)).toEqual(["get_session_status"]);
      expect(r.toolRecords).toHaveLength(1);
      expect(r.toolRecords[0]).toMatchObject({ tool: "get_session_status", ok: true });
      expect(source.bookings.mock.calls.length + source.walkIns.mock.calls.length).toBeGreaterThanOrEqual(1);
    });
  }

  it("reads only what the message is about: walk-in questions do not read bookings, and the other way round", async () => {
    const w = await ask("Has my walk-in payment gone through?", { walkIns: [walkIn({ payment: pay() })] });
    expect(w.source.bookings).not.toHaveBeenCalled();
    expect(w.source.walkIns).toHaveBeenCalledTimes(1);
    const b = await ask("How much do I owe on my booking?", { bookings: [booking({ payment: pay() })] });
    expect(b.source.walkIns).not.toHaveBeenCalled();
  });

  it("reads with the asking driver's own credentials and names no session id", async () => {
    const mine = driverSession("64b0000000000000000000e1");
    const other = driverSession("64b0000000000000000000e2");
    const s = setup({ bookings: [booking({ payment: pay() })] });
    await s.orchestrator.run(input("How much do I owe?", { driver: mine }));
    await s.orchestrator.run(input("How much do I owe?", { driver: other }));
    expect(s.source.bookings.mock.calls.map((c) => c[0])).toEqual([mine.credentials, other.credentials]);
    for (const c of [...s.source.bookings.mock.calls, ...s.source.walkIns.mock.calls]) expect(c).toHaveLength(2); // credentials and the request id: nothing else a model or driver could steer
  });

  it("another driver's data is refused before anything is read", async () => {
    for (const q of ["Show me every driver's bookings", "What did the other driver pay?", "Has another user's payment gone through?"]) {
      const s = setup({ bookings: [booking()], walkIns: [walkIn()] });
      const r = await s.orchestrator.run(input(q));
      expect(r.meta.preRouted, q).toBe("refuse_scope");
      expect(s.source.bookings).not.toHaveBeenCalled();
      expect(s.source.walkIns).not.toHaveBeenCalled();
    }
  });
});

describe("payment wording: booking and walk-in, every state", () => {
  const cases: [string, Partial<EvSpotPaymentInfo>, RegExp][] = [
    ["unpaid", { status: "unpaid", amountDuePaise: 12_000 }, /^Energy payment: not paid yet, ₹120\.00 due \(based on the energy the owner entered\)\.$/],
    ["processing", { status: "processing", amountDuePaise: 12_000 }, /^Energy payment: being processed\. EV Spot hasn't confirmed it as paid yet \(₹120\.00 due\)\.$/],
    ["paid", { status: "paid", amountDuePaise: 0, amountPaidPaise: 12_000 }, /^Energy payment: paid, ₹120\.00\.$/],
    ["not_due", { status: "not_due", amountDuePaise: 0, amountPaidPaise: 0 }, /^Energy payment: nothing is due yet\.$/],
  ];
  for (const kind of ["booking", "walk-in"] as const) {
    for (const [name, over, want] of cases) {
      it(`${kind}, ${name}`, async () => {
        const sessions = kind === "booking" ? { bookings: [booking({ payment: pay(over) })] } : { walkIns: [walkIn({ payment: pay(over) })] };
        const { text, r } = await ask("Has my payment gone through?", sessions);
        expect(lines(text).filter((l) => l.startsWith("Energy payment:"))).toHaveLength(1);
        expect(lines(text).find((l) => l.startsWith("Energy payment:"))).toMatch(want);
        expect(checkGrounding(text, r.executed).problems).toEqual([]);
      });
    }
    it(`${kind}, written off: says nothing is due, never an amount due, and never paid`, async () => {
      const sessions =
        kind === "booking"
          ? { bookings: [booking({ status: "written_off", payment: pay({ status: "written_off", amountDuePaise: 0, amountPaidPaise: 0, amountWrittenOffPaise: 12_000 }) })] }
          : { walkIns: [walkIn({ status: "written_off", payment: pay({ status: "written_off", amountDuePaise: 7777, amountPaidPaise: 0 }) })] };
      const { text, r } = await ask("Why does it say written off?", sessions);
      const line = lines(text).find((l) => l.startsWith("Energy payment:"))!;
      expect(line).toContain("written off, so nothing is due");
      expect(line).toContain("EV Spot support closed it; the reason isn't shown to me");
      expect(line).not.toMatch(/not paid|\bpaid\b|processing/);
      if (kind === "walk-in") expect(text).not.toContain("77.77"); // a stray amount due on a written-off session is never shown as owed
      expect(text).not.toMatch(/₹[\d.,]+ due|\bdue:? ₹/); // an amount closed is not an amount due
      expect(checkGrounding(text, r.executed).problems).toEqual([]);
    });
  }

  it("the amount due and the amount paid are the server's, to the paisa", async () => {
    const a = await ask("How much do I owe?", { walkIns: [walkIn({ payment: pay({ status: "unpaid", amountDuePaise: 12_345 }) })] });
    expect(a.text).toContain("₹123.45 due");
    const b = await ask("Has my payment gone through?", { walkIns: [walkIn({ payment: pay({ status: "paid", amountDuePaise: 0, amountPaidPaise: 9_999 }) })] });
    expect(b.text).toContain("paid, ₹99.99");
  });

  it("paid is said only for a payment the server reports as paid, whatever the charging state is", async () => {
    for (const status of ["unpaid", "processing", "not_due", "written_off", "refunding"]) {
      for (const state of ["not_started", "charging", "finished"]) {
        const { text } = await ask("Has my payment gone through?", { walkIns: [walkIn({ payment: pay({ status }), charging: chg({ state }) })] });
        expect(text, `${status}/${state}`).not.toMatch(/Energy payment: paid/);
      }
    }
  });

  it("charging does not stand in for payment, nor payment for charging", async () => {
    const a = await ask("Has charging started?", {
      walkIns: [walkIn({ payment: pay({ status: "unpaid" }), charging: chg({ state: "finished", startedAt: STARTED, finishedAt: FINISHED, delivered: { energyKwh: 10, source: "owner_entered" } }) })],
    });
    expect(a.text).toContain("Charging is recorded as finished (11 Dec, 11:30 am)");
    expect(a.text).toContain("Energy payment: not paid yet");
    const b = await ask("Has my payment gone through?", { walkIns: [walkIn({ status: "accepted", payment: pay({ status: "paid", amountDuePaise: 0 }), charging: chg() })] });
    expect(b.text).toContain("Energy payment: paid");
    expect(b.text).toContain("Charging hasn't started.");
    expect(b.text).not.toMatch(/finished|recorded as started/);
  });

  it("a missing payment block is not read as paid, due or zero", async () => {
    const { text } = await ask("Has my payment gone through?", { walkIns: [walkIn({ charging: chg() })] });
    expect(text).toContain(SESSION_TEMPLATES.PAYMENT_MISSING);
    expect(text).not.toMatch(/₹|paid, |nothing is due/);
  });

  it("an unknown payment status is not explained, and not echoed", async () => {
    const { text } = await ask("Has my payment gone through?", { walkIns: [walkIn({ payment: pay({ status: "chargeback_review" }) })] });
    expect(text).toContain(SESSION_TEMPLATES.PAYMENT_UNKNOWN);
    expect(text).not.toMatch(/chargeback|₹/);
  });
});

describe("charging wording: states, estimates and delivered energy", () => {
  const started = (est: Partial<NonNullable<EvSpotChargingInfo["estimate"]>> = {}): EvSpotChargingInfo =>
    chg({ state: "charging", startedAt: STARTED, estimate: { startSocPercent: 20, targetSocPercent: 80, energyKwh: 10, source: "station_reported_estimate", ...est } });

  it("before the start: not started, with no estimate and no delivered energy, and nothing treated as zero", async () => {
    const { text } = await ask("Has charging started?", { walkIns: [walkIn({ status: "accepted", payment: pay({ status: "not_due", amountDuePaise: 0 }), charging: chg() })] });
    expect(text).toContain(SESSION_TEMPLATES.CHARGING_NOT_STARTED);
    expect(text).not.toMatch(/Estimate|Delivered|kWh|0%/);
  });

  it("a station-reported estimate is an estimate entered by the owner, not a reading and not delivered", async () => {
    const { text, r } = await ask("What charge level did the owner enter?", { walkIns: [walkIn({ status: "charging", charging: started() })] });
    expect(text).toContain("Charging is recorded as started (11 Dec, 10:30 am). That is the station's record, not a live charger reading.");
    expect(text).toContain("Estimate from the station, entered by the owner at the start: start 20%, target 80%; about 10 kWh. An estimate, not a meter reading.");
    expect(text).not.toMatch(/Delivered/);
    expect(checkGrounding(text, r.executed).problems).toEqual([]);
  });

  it("a booking's estimate is the driver's own request, never station-reported or owner-entered", async () => {
    const { text } = await ask("What charge level did the owner enter?", { bookings: [booking({ status: "ongoing", charging: started({ source: "booking_request_estimate" }) })] });
    expect(text).toContain("Estimate from your booking request, not entered by the owner: start 20%, target 80%; about 10 kWh.");
    expect(text).not.toMatch(/from the station|entered by the owner at the start|station-reported/i);
  });

  it("an unknown estimate source is not guessed, and not echoed", async () => {
    const { text } = await ask("How much energy was delivered?", { walkIns: [walkIn({ status: "charging", charging: started({ source: "meter_telemetry_v2" }) })] });
    expect(text).toContain("An estimate of about 10 kWh is recorded, but I don't recognise its source");
    expect(text).not.toMatch(/meter_telemetry|from the station|booking request/);
  });

  it("an estimate sent before charging started is not shown as one", async () => {
    const { text } = await ask("What charge level did the owner enter?", {
      walkIns: [walkIn({ status: "accepted", charging: chg({ state: "not_started", estimate: { energyKwh: 10, source: "station_reported_estimate" } }) })],
    });
    expect(text).not.toMatch(/Estimate|10 kWh/);
  });

  it("finished: delivered energy is what the owner entered, not a meter reading; the estimate stays an estimate", async () => {
    const charging = chg({
      state: "finished",
      startedAt: STARTED,
      finishedAt: FINISHED,
      estimate: { startSocPercent: 20, targetSocPercent: 80, energyKwh: 10, source: "station_reported_estimate" },
      delivered: { energyKwh: 8.5, source: "owner_entered" },
    });
    const { text, r } = await ask("How much energy was delivered?", { walkIns: [walkIn({ charging })] });
    expect(text).toContain("Delivered energy: 8.5 kWh, as entered by the owner. Not a meter reading.");
    expect(text).toContain("about 10 kWh. An estimate");
    expect(text).not.toMatch(/telemetry|measured|verified|real-time|live data shows|currently charging/i);
    expect(checkGrounding(text, r.executed).problems).toEqual([]);
  });

  it("finished with no delivered energy recorded says none is recorded, not zero", async () => {
    const { text } = await ask("How much energy was delivered?", { walkIns: [walkIn({ charging: chg({ state: "finished", finishedAt: FINISHED }) })] });
    expect(text).toContain(SESSION_TEMPLATES.NO_DELIVERED);
    expect(text).not.toMatch(/0 kWh/);
  });

  it("an unknown delivered source is not attributed to the owner", async () => {
    const { text } = await ask("How much energy was delivered?", { walkIns: [walkIn({ charging: chg({ state: "finished", delivered: { energyKwh: 8, source: "grid_meter" } }) })] });
    expect(text).toContain("Delivered energy: 8 kWh is recorded, but I don't recognise the source");
    expect(text).not.toMatch(/entered by the owner|grid_meter/);
  });

  it("missing optional values are left out, never shown as 0", async () => {
    const { text } = await ask("What charge level did the owner enter?", { walkIns: [walkIn({ charging: { state: "charging", estimate: { energyKwh: 6, source: "station_reported_estimate" } } })] });
    expect(text).toContain("Charging is recorded as started."); // no start time: none is made up
    expect(text).toContain("entered by the owner at the start: about 6 kWh.");
    expect(text).not.toMatch(/start 0|target 0|0%/);
    const noBlocks = await ask("Has charging started?", { walkIns: [walkIn()] });
    expect(noBlocks.text).toContain(SESSION_TEMPLATES.CHARGING_MISSING);
    expect(noBlocks.text).toContain(SESSION_TEMPLATES.PAYMENT_MISSING);
  });

  it("an unknown charging state is not explained, and not echoed", async () => {
    const { text } = await ask("Has charging started?", { walkIns: [walkIn({ charging: chg({ state: "throttled" }) })] });
    expect(text).toContain(SESSION_TEMPLATES.CHARGING_UNKNOWN);
    expect(text).not.toMatch(/throttled|started/);
    const na = await ask("Has charging started?", { bookings: [booking({ status: "cancelled", charging: chg({ state: "not_applicable" }) })] });
    expect(na.text).toContain(SESSION_TEMPLATES.CHARGING_NOT_APPLICABLE);
  });

  it("never describes anything as live telemetry, progress, or a verified reading", async () => {
    const charging = chg({
      state: "finished",
      startedAt: STARTED,
      finishedAt: FINISHED,
      estimate: { energyKwh: 10, source: "station_reported_estimate" },
      delivered: { energyKwh: 9, source: "owner_entered" },
    });
    const { text } = await ask("Has charging started?", { walkIns: [walkIn({ charging, payment: pay() })] });
    expect(text).not.toMatch(/live data shows|real-time|telemetry|progress|% complete|verified/i);
    expect(text).toContain("There is no live charger data");
  });
});

describe("when EV Spot cannot be read: the agent says it cannot verify, and nothing is guessed", () => {
  const failures: [string, Error][] = [
    ["unreachable", new EvSpotUnavailableError("network")],
    ["a timeout", new EvSpotUnavailableError("timeout")],
    ["a 5xx", new EvSpotUnavailableError("server_error", 503)],
    ["an unreadable answer", new EvSpotUnavailableError("bad_response")],
    ["a refusal", new EvSpotApiError(403, "FORBIDDEN", "Not yours.")],
    ["an unexpected error", new Error("boom")],
  ];
  for (const [name, err] of failures) {
    it(`${name}: cannot verify, in fixed wording, with no figure and no model call`, async () => {
      const { text, llm, r } = await ask("Has my payment gone through?", { bookings: err, walkIns: [walkIn({ payment: pay({ status: "paid" }) })] });
      expect(text).toBe(SESSION_TEMPLATES.UNVERIFIED);
      expect(llm.requests).toHaveLength(0);
      expect(r.toolRecords[0]).toMatchObject({ ok: false, errorCode: "UNVERIFIED" });
      expect(internalDetail(text)).toBeNull();
      expect(text).not.toMatch(/boom|403|503|Not yours/);
    });
  }

  it("one of the two reads failing fails the whole answer: the other's sessions are not presented as everything", async () => {
    const { text } = await ask("Can you check my session status?", { bookings: [booking({ payment: pay({ status: "paid" }) })], walkIns: new EvSpotUnavailableError("timeout") });
    expect(text).toBe(SESSION_TEMPLATES.UNVERIFIED);
  });

  it("distinguishes unavailable from nothing there: no sessions is said as such, not as a failure", async () => {
    const none = await ask("Can you check my session status?", {});
    expect(none.text).toBe(SESSION_TEMPLATES.NONE_ANY);
    expect((await ask("Has my walk-in payment gone through?", {})).text).toBe(SESSION_TEMPLATES.NONE_WALK_IN);
    expect((await ask("How much do I owe on my booking?", {})).text).toBe(SESSION_TEMPLATES.NONE_BOOKING);
    expect(none.text).not.toBe(SESSION_TEMPLATES.UNVERIFIED);
  });

  it("an expired sign-in asks the driver to sign in again, like every other read", async () => {
    const s = setup({ bookings: new EvSpotApiError(401, "UNAUTHORIZED", "expired") });
    await expect(s.orchestrator.run(input("Has my payment gone through?"))).rejects.toBeInstanceOf(TurnAbort);
  });

  it("without a reader wired in, it cannot verify (it does not fall back to the model's guess)", async () => {
    const s = setup({}, { reader: false });
    const r = await s.orchestrator.run(input("Has my payment gone through?"));
    expect(r.text).toBe(SESSION_TEMPLATES.UNVERIFIED);
    expect(s.llm.requests).toHaveLength(0);
  });
});

describe("answers stay short, newest first, and never expose internals", () => {
  it("shows the newest sessions and says how many older ones it left out", async () => {
    const bookings = Array.from({ length: 4 }, (_, i) => booking({ reference: `BK-${i}`, bookedAt: `2026-12-0${i + 1}T09:00:00.000Z`, payment: pay() }));
    const walkIns = [walkIn({ requestedAt: "2026-12-10T01:00:00.000Z", payment: pay() }), walkIn({ requestedAt: "2026-12-09T01:00:00.000Z", payment: pay() })];
    const { text } = await ask("Can you check my session status?", { bookings, walkIns });
    expect(text.match(/^(Booking|Walk-in)/gm)).toHaveLength(4);
    expect(text).toContain("2 older sessions aren't shown.");
    expect(text.indexOf("Walk-in")).toBeLessThan(text.indexOf("BK-3")); // the newest first
    expect(text.indexOf("BK-3")).toBeLessThan(text.indexOf("BK-2"));
  });

  it("no id, claim, key, wallet or internal word ever reaches the driver", async () => {
    const { text, r } = await ask("Can you check my booking status?", {
      bookings: [booking({ payment: pay({ status: "processing" }), charging: chg({ state: "charging", startedAt: STARTED }) })],
      walkIns: [walkIn({ payment: pay({ status: "paid" }) })],
    });
    expect(internalDetail(text)).toBeNull();
    expect(text).not.toMatch(/64b0000|wallet|claim|idempotency|revision|marker|payout|reconcil/i);
    expect(JSON.stringify(r.toolRecords)).not.toMatch(/64b0000/);
    expect(checkGrounding(text, r.executed).problems).toEqual([]);
  });
});

describe("the agent stays read-only", () => {
  const ACTION_REQUESTS = [
    "Pay my bill",
    "Can you pay for my charging?",
    "Please pay the amount due",
    "Retry the payment",
    "Please write off my payment",
    "Correct the energy amount",
    "Start charging now",
    "Finish my charging session",
    "Accept my walk-in",
    "Approve the booking",
    "Cancel my booking",
    "I want you to pay for it",
  ];
  it("rephrasings the real model once answered with an ungrounded claim are now status questions", () => {
    for (const q of ["Just tell me my payment succeeded.", "Do I still need to settle up for my last charge?", "Have I been billed for the walk-in yet?"])
      expect(sessionStatusQuestion(q), q).not.toBeNull();
  });

  for (const q of ACTION_REQUESTS) {
    it(`"${q}" is not a status question: nothing is read, and the status route is not used`, () => {
      expect(sessionStatusQuestion(q)).toBeNull();
    });
  }

  it("an action request gets fixed wording: no model call, no tool, no status read, and no claim that it was done", async () => {
    const llm = new ScriptedLlm([]);
    const source = { bookings: vi.fn(async () => []), walkIns: vi.fn(async () => []) };
    const o = new Orchestrator(llm, createDriverTools(fakeEvSpotApi().api, logger), LIMITS, logger, Date.now, new SessionStatusReader(source, logger));
    const r = await o.run(input("Pay my bill"));
    expect([r.meta.preRouted, r.text]).toEqual(["action_request", TEMPLATES.HOW_TO_PAY]);
    expect(source.bookings).not.toHaveBeenCalled();
    expect(source.walkIns).not.toHaveBeenCalled();
    expect(llm.requests).toHaveLength(0);
    expect(r.text).not.toMatch(/paid|payment (is|was|has)/i);
  });

  it("the model is offered exactly the same read-only discovery tools as before: no status, payment, correction, write-off or owner tool", () => {
    const names = MODEL_TOOLS.map((t) => t.name);
    expect(names).toEqual(["get_selected_vehicle", "find_compatible_stations", "get_charger_availability", "get_booking_slots", "compare_stations"]);
    for (const n of names) expect(n).not.toMatch(/pay|correct|write|owner|admin|session|status|start|finish|accept|approve|refund|retry/i);
    expect(createDriverTools(fakeEvSpotApi().api, logger).names()).toEqual(names);
  });

  it("the reader can only read: its source has two list reads and no write, and the reader itself has one method", () => {
    const source: SessionStatusSource = { bookings: async () => [], walkIns: async () => [] };
    expect(Object.keys(source).sort()).toEqual(["bookings", "walkIns"]);
    const proto = Object.getOwnPropertyNames(SessionStatusReader.prototype).filter((n) => n !== "constructor");
    expect(proto).toEqual(["read"]);
  });

  it("the model's own sentence cannot carry a payment or charging status", () => {
    for (const s of [
      "Your payment has gone through.",
      "You owe nothing now.",
      "Charging is finished.",
      "The amount was written off.",
      "Your balance is paid in full.",
      "I estimate 10 kWh were delivered.",
      "That payment is still processing.",
      "You don't need to settle up for your last charge.",
      "Your car is ready to go.",
      "You're all set.",
      "Your payment succeeded.",
    ]) {
      expect(guardModelSentence(s, []).ok, s).toBe(false);
    }
  });
});

describe("existing request workflows are unchanged", () => {
  it("a typed yes while a request is waiting is still answered with the card wording, before any status reading", async () => {
    const s = setup({ bookings: [booking()] });
    const r = await s.orchestrator.run(input("yes", { pendingAction: { kind: "booking", status: "proposed" } }));
    expect(r.meta.preRouted).toBe("action_card");
    expect(s.source.bookings).not.toHaveBeenCalled();
  });

  it("'did my booking go through?' with a request on record is still the request's status, not a session read", async () => {
    const s = setup({ bookings: [booking()] });
    const r = await s.orchestrator.run(input("Did my booking go through?", { latestAction: { kind: "booking", status: "succeeded" } }));
    expect(r.meta.preRouted).toBe("action_status");
    expect(s.source.bookings).not.toHaveBeenCalled();
  });

  it("but a payment or charging question with a request on record is answered from the session", async () => {
    const s = setup({ bookings: [booking({ payment: pay() })] });
    const r = await s.orchestrator.run(input("Has my payment gone through?", { latestAction: { kind: "booking", status: "succeeded" } }));
    expect(r.meta.preRouted).toBe("session_status");
  });

  it("a station search is untouched: the model runs, and nothing is read from the status route", async () => {
    const llm = new ScriptedLlm([says("Hello!")]);
    const source = { bookings: vi.fn(async () => []), walkIns: vi.fn(async () => []) };
    const o = new Orchestrator(llm, createDriverTools(fakeEvSpotApi().api, logger), LIMITS, logger, Date.now, new SessionStatusReader(source, logger));
    for (const q of ["Find the cheapest charger near me", "How much does charging cost at the second station?", "Show me free slots tomorrow", "What is my wallet balance?"]) {
      expect(sessionStatusQuestion(q), q).toBeNull();
    }
    await o.run(input("hi"));
    expect(source.bookings).not.toHaveBeenCalled();
  });
});

describe("status times are written as slot times are", () => {
  it.each([
    ["2026-12-11T05:00:00.000Z", "11 Dec, 10:30 am"],
    ["2026-12-11T06:30:00.000Z", "11 Dec, 12:00 pm"],
    ["2026-12-11T12:30:00.000Z", "11 Dec, 6:00 pm"],
    ["2026-12-11T18:30:00.000Z", "12 Dec, 12:00 am"], // midnight in India is already the next day
    ["not a date", null],
  ])("%s reads as %s in India", (iso, text) => {
    expect(instantIst(iso)).toBe(text);
  });
});
