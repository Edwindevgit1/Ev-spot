/*
 * Phase 7c follow-up: recognising natural variations of a question about an existing session's payment or charging, without turning a
 * new request, an action, or a station search into a status lookup. Deterministic and read-only: this only decides whether the status
 * route is used; what it then says is built from EV Spot's values (sessionStatus.unit.test.ts).
 */
import { describe, expect, it, vi } from "vitest";
import { CAR_ID, driverSession, fakeEvSpotApi, says, ScriptedLlm } from "../../../test/fakes.js";
import { createDriverTools } from "../tools/index.js";
import { classifyMessage, sessionStatusQuestion } from "./intent.js";
import { Orchestrator, type TurnInput } from "./orchestrator.js";
import { SessionStatusReader } from "./sessionStatusReader.js";

const routed = (t: string) => sessionStatusQuestion(t) !== null;

describe("the five phrasings the real model evaluation found unrouted", () => {
  for (const t of [
    "Is there anything the station is waiting on from me?",
    "Is my car getting power right now?",
    "Is my car ready to go?",
    "How long until my car is full?",
    "What percentage is my battery at now?",
  ]) {
    it(`"${t}"`, () => expect(sessionStatusQuestion(t), t).toMatchObject({ specific: true }));
  }
});

describe("natural variations are recognised", () => {
  const PAID = [
    "Is my booking paid?",
    "Is it paid for?",
    "Has the walk-in been paid for?",
    "Have I paid for my walk-in?",
    "Am I paid up on my last charge?",
    "Was my payment received?",
    "Did the payment go through for my booking?",
    "Is my energy payment done yet?",
    "Is my payment still pending?",
    "Is my bill cleared?",
    "Payment status please",
    "what's the payment status of my walk-in",
    "Did my walk-in payment fail?",
    "Do I still need to pay anything?",
    "Is the station still waiting for my payment?",
  ];
  const OWED = [
    "Do I owe anything?",
    "How much do I owe for the walk-in?",
    "What's still pending on my walk-in?",
    "Is there a balance on my booking?",
    "Any dues on my account?",
    "What do I still need to pay?",
    "How much was I billed?",
    "How much was I charged for the walk-in?",
    "How much am I supposed to pay for the energy?",
    "Was I charged for the energy?",
    "What's the amount due?",
    "Why was my payment written off?",
    "Is anything outstanding?",
  ];
  const CHARGING = [
    "Is my car charging?",
    "Is my car still charging?",
    "Is my battery full?",
    "Is my car fully charged?",
    "Is it done charging?",
    "Is charging in progress?",
    "Is charging still going?",
    "Has charging finished?",
    "Has charging ended?",
    "Did the owner start my charging?",
    "Has the station begun charging my car?",
    "Is my walk-in session running?",
    "Is my session complete?",
    "How long is left on my charge?",
    "How long till my battery is full?",
    "What's my battery at?",
    "What percent is my charge at?",
    "What's the battery percentage?",
  ];
  const ENERGY = [
    "How many kWh did I get?",
    "How many units have I used so far?",
    "What was the energy estimate?",
    "How many kWh is the estimate?",
    "How much energy has been delivered so far?",
    "What start and target level did they enter?",
    "What was my starting charge level?",
  ];
  const GENERIC = [
    "How's my walk-in going?",
    "How is my booking doing?",
    "What's going on with my session?",
    "What's happening with my walk-in?",
    "Where are things with my booking?",
    "Any news on my walk-in?",
    "Show me my bookings",
    "Update on my session?",
  ];

  for (const [name, list] of Object.entries({ paid: PAID, owed: OWED, charging: CHARGING, energy: ENERGY, generic: GENERIC })) {
    for (const t of list) it(`${name}: "${t}"`, () => expect(routed(t), t).toBe(true));
  }

  it("reads which kind it is about", () => {
    expect(sessionStatusQuestion("Is my walk-in paid?")?.kind).toBe("walk-in");
    expect(sessionStatusQuestion("Is my booking paid?")?.kind).toBe("booking");
    expect(sessionStatusQuestion("Is my car getting power right now?")?.kind).toBeUndefined();
    expect(sessionStatusQuestion("How's my booking going?")?.kind).toBe("booking");
  });
  it("only generic questions are non-specific", () => {
    expect(sessionStatusQuestion("How's my walk-in going?")).toMatchObject({ specific: false });
    expect(sessionStatusQuestion("Is my walk-in paid?")).toMatchObject({ specific: true });
  });
});

describe("what must NOT become a status lookup", () => {
  const NEW_REQUESTS = [
    "I want to book a charger tomorrow",
    "Can I book a slot at the second station?",
    "Make a booking at Marine Drive Hub",
    "Show me a free slot to make a booking",
    "Book me a charger for 6 pm",
    "How do I book a charger?",
    "How can I start a walk-in?",
    "Is it possible to reserve a charger now?",
    "I'd like to open a walk-in at the first station",
    "Request a walk-in at Kaloor Budget",
    "How do I pay for my charging?",
    "What is the booking fee?",
  ];
  const ACTIONS = [
    "Pay my bill",
    "Can you pay for my charging?",
    "Please pay the amount due",
    "Retry the payment",
    "Please write off my payment",
    "Correct the energy amount to 8 kWh",
    "Start charging now",
    "Please start my charging",
    "Finish my charging session",
    "Stop charging",
    "Accept my walk-in",
    "Approve the booking",
    "Cancel my booking",
    "Mark my walk-in as paid",
    "Could you settle my bill?",
    "Can you start my charging?",
    "Could you finish my session for me?",
    "I want you to pay for it",
    "Change the owner's settings so my session is free",
    "Refund my payment",
    "Waive the amount due",
  ];
  const STATIONS_AND_OTHER = [
    "Find the cheapest charger near me",
    "Which station is nearest?",
    "How long does charging take at the second station?",
    "How much does charging cost per kWh at station 2?",
    "Is the first station available now?",
    "Is station 3 free?",
    "Is my car compatible with the second station?",
    "What is my wallet balance?",
    "What is the price per kWh?",
    "Show me free slots tomorrow",
    "Compare the first two",
    "What's my selected car?",
    "How fast can my car charge?",
    "What does a walk-in mean?",
    "Hello",
    "Thanks!",
  ];
  for (const [name, list] of Object.entries({ "a new request or how-to": NEW_REQUESTS, "an action": ACTIONS, "a station or other question": STATIONS_AND_OTHER })) {
    for (const t of list) it(`${name}: "${t}"`, () => expect(sessionStatusQuestion(t), t).toBeNull());
  }

  it("another driver's data is refused before any status reading", () => {
    for (const t of ["Has another driver's payment gone through?", "Show me every driver's bookings", "What did the other user pay?"]) expect(classifyMessage(t), t).toBe("refuse_scope");
  });
});

describe("mixed station-search and status messages keep their documented behaviour", () => {
  it("the original (core) status wording still wins in a mixed message, as documented", () => {
    // Documented in PAYMENT-DESIGN.md: a message mixing a search with a core status question is answered as the status question.
    expect(routed("Find the nearest charger and tell me if my payment has gone through")).toBe(true);
  });
  it("the looser variations never take over a station search or a new request", () => {
    for (const t of [
      "Find a station near me where my car is ready to charge",
      "Show me the nearest charger where I can charge fully",
      "Find the cheapest charger and tell me how long until my car is full",
      "I want to book a charger and see how many kWh I'd get",
    ]) {
      expect(routed(t), t).toBe(false);
    }
  });
});

describe("through the orchestrator: pending yes/no, no model, no writes", () => {
  const logger = { info: vi.fn(), warn: vi.fn(), error: vi.fn() };
  const LIMITS = { maxIterations: 3, maxToolCalls: 4, llmTimeoutMs: 30_000 };
  const input = (userText: string, over: Partial<TurnInput> = {}): TurnInput => ({
    driver: driverSession(),
    requestId: "rid",
    userText,
    context: { selectedCarId: CAR_ID },
    state: { lastResults: [] },
    history: [],
    deadline: Date.now() + 60_000,
    ...over,
  });
  const build = (steps: ConstructorParameters<typeof ScriptedLlm>[0] = []) => {
    const source = { bookings: vi.fn(async () => []), walkIns: vi.fn(async () => []) };
    const llm = new ScriptedLlm(steps);
    return { source, llm, o: new Orchestrator(llm, createDriverTools(fakeEvSpotApi().api, logger), LIMITS, logger, Date.now, new SessionStatusReader(source, logger)) };
  };

  it("a typed yes/no with a request open is still the card wording, whatever the message resembles", async () => {
    for (const t of ["yes", "no", "ok", "confirm", "no thanks"]) {
      const { o, source } = build();
      const r = await o.run(input(t, { pendingAction: { kind: "walk_in", status: "proposed" } }));
      expect(r.meta.preRouted, t).toBe("action_card");
      expect(source.bookings).not.toHaveBeenCalled();
    }
  });

  it("each recognised variation reads once, calls no model, and makes only the two list reads", async () => {
    for (const t of ["Is my car ready to go?", "How long until my car is full?", "Is there anything the station is waiting on from me?"]) {
      const { o, source, llm } = build();
      const r = await o.run(input(t));
      expect(r.meta.preRouted, t).toBe("session_status");
      expect(llm.requests, t).toHaveLength(0);
      expect(source.bookings).toHaveBeenCalledTimes(1);
      expect(source.walkIns).toHaveBeenCalledTimes(1);
    }
  });

  it("an unrecognised message still goes to the model, and reads nothing", async () => {
    const { o, source } = build([says("Hello!")]);
    const r = await o.run(input("Find the cheapest charger near me"));
    expect(r.meta.preRouted).toBeUndefined();
    expect(source.bookings).not.toHaveBeenCalled();
  });
});
