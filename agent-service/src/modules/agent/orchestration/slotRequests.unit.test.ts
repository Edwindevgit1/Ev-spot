/*
 * Narrowing a slot list to the charger and time of day the driver asked for, and answering how paying works: single messages and
 * conversations, with each turn's state carried to the next as the service does it.
 */
import { describe, expect, it, vi } from "vitest";
import { call, calls, CAR_ID, driverSession, fakeEvSpotApi, S1, S2, S3, says, ScriptedLlm, slotsFor } from "../../../test/fakes.js";
import { checkGrounding } from "../evaluation/grounding.js";
import { createDriverTools } from "../tools/index.js";
import { slotFollowUp } from "./followUps.js";
import { actionRequest, isPaymentMethodQuestion, namedCharger } from "./intent.js";
import { Orchestrator } from "./orchestrator.js";
import type { RefState } from "./references.js";
import { TEMPLATES } from "./replies.js";
import { isUnclear, timeWindow, windowLabel } from "./timeWindow.js";

const logger = { info: vi.fn(), warn: vi.fn(), error: vi.fn() };
const list = (): RefState => ({
  lastResults: [
    { position: 1, stationId: S1, name: "Marine Drive Hub" },
    { position: 2, stationId: S2, name: "Kaloor Budget" },
    { position: 3, stationId: S3, name: "Fort Kochi Fast" },
  ],
  lastResultsAt: new Date(),
});

/** One free slot at each of these India times on two chargers. */
const HOURS = ["09:00", "12:30", "16:00", "18:00", "19:00", "22:00"];
const day = (stationId: string, date: string, chargerIndex?: number) => {
  const base = slotsFor(stationId, date);
  const slots = HOURS.map((h) => {
    const start = new Date(`${base.date}T${h}:00+05:30`);
    return { startsAt: start.toISOString(), endsAt: new Date(start.getTime() + 3_600_000).toISOString() };
  });
  const chargers = [0, 1].map((i) => ({ ...base.chargers[0]!, chargerIndex: i, chargerId: `EVS-d1-C${i + 1}`, slots }));
  return { ...base, chargers: chargerIndex === undefined ? chargers : [chargers[chargerIndex]!] };
};

/** A conversation: each message runs with the state the one before left. */
function chat(...modelSteps: ConstructorParameters<typeof ScriptedLlm>[0]) {
  const { api, mocks } = fakeEvSpotApi({ bookingSlots: vi.fn(async (_c: unknown, q: { stationId: string; date: string; chargerIndex?: number }) => day(q.stationId, q.date, q.chargerIndex)) });
  const llm = new ScriptedLlm(modelSteps);
  const orchestrator = new Orchestrator(llm, createDriverTools(api, logger), { maxIterations: 3, maxToolCalls: 4, llmTimeoutMs: 30_000 }, logger);
  let state = list();
  const say = async (userText: string) => {
    const r = await orchestrator.run({ driver: driverSession(), requestId: "r", userText, context: { selectedCarId: CAR_ID }, state, history: [], deadline: Date.now() + 60_000 });
    state = r.state;
    const asked = mocks.bookingSlots.mock.calls.at(-1)?.[1] as { stationId: string; date: string; chargerIndex?: number } | undefined;
    const card = r.cards.find((c) => c.type === "slots") as { timeFilter?: string; chargers: { slots: { startsAt: string }[] }[] } | undefined;
    // The times listed on the card, as India clock hours.
    const listed = card?.chargers[0]?.slots.map((s) => new Date(s.startsAt).toLocaleTimeString("en-GB", { timeZone: "Asia/Kolkata", hour: "2-digit", minute: "2-digit" }));
    if (r.executed.length) expect(checkGrounding(r.text, r.executed).problems).toEqual([]);
    return { r, asked: asked!, card, listed };
  };
  return { say, llm, mocks };
}
const slotsCall = (station: number, date: string, extra: Record<string, unknown> = {}) => [calls(call("get_booking_slots", { station, date, ...extra })), says("Here you go.")];

describe("a car's name is not a charger", () => {
  it.each([
    "Slots for my Citroen C3 at the second one today",
    "I drive a Citroën C3, what slots are free today at the second one?",
    "Free slots today for my C3 at the second one",
    "My car is C3. Slots today at the second one?",
    "Slots today at the second one for the e-C3",
    "Is there a slot for a C5 Aircross today at the second one?",
  ])("%j filters no charger, even when the model sends one", async (text) => {
    expect(namedCharger(text)).toBeUndefined();
    const { say } = chat(...slotsCall(2, "today", { charger: 3 }));
    const { asked, r } = await say(text);
    expect(asked).not.toHaveProperty("chargerIndex");
    expect(r.text).not.toContain("only");
  });

  it.each([
    ["Slots on C2", 2],
    ["only C2 please", 2],
    ["C2 slots at the second one", 2],
    ["what about C2?", 2],
    ["charger 2", 2],
    ["the second charger", 2],
    ["My Citroen C3: slots on C2", 2],
    ["C1 or C2?", undefined],
    ["on C1 and C2", undefined],
  ])("%j names charger %s", (text, charger) => {
    expect(namedCharger(text)).toBe(charger);
  });
});

describe("the chosen charger is kept across follow-ups", () => {
  it("another day, a time and 'same charger' keep it; another station and 'all chargers' drop it", async () => {
    const { say, llm } = chat(...slotsCall(2, "today"), ...slotsCall(2, "tomorrow"));
    expect((await say("Slots on C2 at the second one today")).asked).toMatchObject({ stationId: S2, chargerIndex: 1 });
    const modelCalls = llm.requests.length;

    const next = await say("What about tomorrow?");
    expect(next.asked).toMatchObject({ stationId: S2, date: "tomorrow", chargerIndex: 1 });
    expect(next.r.text).toContain("charger C2 only");
    expect((await say("Any after 6 pm?")).asked).toMatchObject({ date: "2026-12-11", chargerIndex: 1 });
    expect((await say("And the second one?")).asked).toMatchObject({ stationId: S2, chargerIndex: 1 });
    expect(llm.requests.length).toBe(modelCalls); // none of those needed the model

    // A follow-up in other words goes to the model, and still keeps it.
    expect((await say("What about tomorrow instead, is anything open?")).asked).toMatchObject({ chargerIndex: 1 });

    const moved = await say("And the third one?");
    expect(moved.asked).toMatchObject({ stationId: S3 });
    expect(moved.asked).not.toHaveProperty("chargerIndex"); // each station numbers its own chargers
  });

  it("'all chargers' and a different charger replace it", async () => {
    const { say } = chat(...slotsCall(2, "today"));
    await say("Slots on C2 at the second one today");
    expect((await say("what about C1?")).asked).toMatchObject({ chargerIndex: 0 });
    expect((await say("all chargers")).asked).not.toHaveProperty("chargerIndex");
    expect((await say("What about tomorrow?")).asked).not.toHaveProperty("chargerIndex");
  });

  it("a new full question does not inherit it", async () => {
    const { say } = chat(...slotsCall(2, "today"), ...slotsCall(2, "tomorrow"));
    await say("Slots on C2 at the second one today");
    expect((await say("What slots are free tomorrow at the second one?")).asked).not.toHaveProperty("chargerIndex");
  });
});

describe("time of day", () => {
  it.each([
    ["after 6 pm", "starting from 6:00 pm"],
    ["from 18:00 onwards", "starting from 6:00 pm"],
    ["6 pm or later", "starting from 6:00 pm"],
    ["before 10 am", "starting before 10:00 am"],
    ["before noon", "starting before 12:00 pm"],
    ["by 9 in the morning", "starting before 9:00 am"],
    ["after 6 in the evening", "starting from 6:00 pm"],
    ["after 04:00", "starting from 4:00 am"],
    ["before 17", "starting before 5:00 pm"],
    ["between 4 and 6 pm", "starting from 4:00 pm and before 6:00 pm"],
    ["from 11 to 2 pm", "starting from 11:00 am and before 2:00 pm"],
    ["after 4 pm but before 8 pm", "starting from 4:00 pm and before 8:00 pm"],
    ["at 6 pm", "covering 6:00 pm"],
    ["around 6 pm", "starting from 5:00 pm and before 7:01 pm"],
    ["tomorrow morning", "starting before 12:00 pm"],
    ["in the afternoon", "starting from 12:00 pm and before 5:00 pm"],
    ["this evening", "starting from 5:00 pm and before 9:00 pm"],
    ["tonight", "starting from 6:00 pm"],
  ])("%j reads as %s", (text, label) => {
    const w = timeWindow(`slots ${text}`);
    expect(w && w !== "all" && !isUnclear(w) ? windowLabel(w) : w).toBe(label);
  });

  it.each([
    "Good morning",
    "slots at number 3",
    "slots on 2026-12-14",
    "find stations within 5 km",
    "anything from 50 kW",
    "charge from 20 to 80 percent",
    "ready after 30 minutes",
    "slots after the 3rd station",
  ])("%j names no time", (text) => {
    expect(timeWindow(text)).toBeUndefined();
  });

  it.each(["after 6", "before 4", "at 5", "around 7", "between 4 and 6", "after 4:30", "from 2 onwards", "after 9", "by 12", "after 4 pm and before 7"])(
    "%j is never read as am or pm: it is unclear",
    (text) => {
      expect(timeWindow(`slots ${text}`)).toEqual({ unclear: "meridiem" });
    },
  );

  it.each(["after work", "before office", "after my yoga", "after I finish", "after lunch", "around dinner time", "later today", "in an hour", "after six", "half past five"])(
    "%j can't be told: the driver is asked",
    (text) => {
      expect(timeWindow(`slots ${text}`)).toEqual({ unclear: "vague" });
    },
  );

  it("a first request lists only the slots asked for, on the reply and the card", async () => {
    const { say } = chat(...slotsCall(2, "today"));
    const { r, card, listed } = await say("Any slots after 6 pm at the second one?");
    expect(listed).toEqual(["18:00", "19:00", "22:00"]);
    expect(card?.timeFilter).toBe("starting from 6:00 pm");
    expect(r.text).toContain("starting from 6:00 pm (station's local time):");
    expect(r.text).not.toContain("4:00 pm");
  });

  it("follow-ups apply it, keep it, replace it and drop it", async () => {
    const { say } = chat(...slotsCall(2, "today"));
    expect((await say("What slots are free today at the second one?")).listed).toEqual(HOURS);
    expect((await say("Any after 6 pm?")).listed).toEqual(["18:00", "19:00", "22:00"]);
    expect((await say("What about tomorrow?")).listed).toEqual(["18:00", "19:00", "22:00"]); // still after 6
    expect((await say("And the third one?")).listed).toEqual(["18:00", "19:00", "22:00"]); // a time holds at any station
    expect((await say("before 10 am")).listed).toEqual(["09:00"]);
    expect((await say("any time")).listed).toEqual(HOURS);
  });

  it("charger and time together, on the first request and after", async () => {
    const { say } = chat(...slotsCall(2, "today"));
    const first = await say("Free slots on charger 2 after 4 pm at the second one today?");
    expect([first.asked.chargerIndex, first.listed]).toEqual([1, ["16:00", "18:00", "19:00", "22:00"]]);
    const next = await say("What about tomorrow?");
    expect([next.asked.chargerIndex, next.asked.date, next.listed]).toEqual([1, "tomorrow", ["16:00", "18:00", "19:00", "22:00"]]);
  });

  it("when nothing is free in that time it says so, not that the day is full", async () => {
    const { say } = chat(...slotsCall(2, "today"));
    const { r } = await say("Slots after 11 pm at the second one today?");
    expect(r.text).toContain("no free slots in that time");
    expect(r.text).not.toContain("no free slots that day");
  });

  it("is not read as part of another question", () => {
    expect(slotFollowUp("Show me the free slots today, please.")).toBeNull();
    expect(slotFollowUp("my booking is after 6 pm, can I cancel it?")).toBeNull();
  });
});

describe("how paying works", () => {
  const questions = [
    "Can I pay with UPI?",
    "Can I pay with UPI at the second station?",
    "Do you accept credit cards?",
    "Is Google Pay supported?",
    "What payment methods are there?",
    "How can I pay by card?",
    "Can I use net banking to pay for charging?",
    "UPI accepted?",
    "What about cards?",
  ];
  it.each(questions)("%j is answered with how the app is paid: no model, no lookup, nothing paid", async (text) => {
    const { say, llm, mocks } = chat();
    const { r } = await say(text);
    expect([r.meta.preRouted, r.text]).toEqual(["payment_methods", TEMPLATES.PAYMENT_METHODS]);
    expect([llm.requests.length, mocks.bookingSlots.mock.calls.length, r.toolRecords.length]).toEqual([0, 0, 0]);
  });

  it.each(["Pay my bill with UPI", "Please pay using UPI", "Can you pay with my card?", "I want to pay by UPI"])("%j is still a request to pay", (text) => {
    expect([isPaymentMethodQuestion(text), actionRequest(text)]).toEqual([false, "pay"]);
  });

  it.each(["Has my UPI payment gone through?", "Find stations that accept UPI nearby", "What does the booking card show?", "Can you pay it now?"])("%j is not a payment-method question", (text) => {
    expect(isPaymentMethodQuestion(text)).toBe(false);
  });

  it("asked in the middle of looking at slots, it leaves the charger and time as they were", async () => {
    const { say } = chat(...slotsCall(2, "today"));
    await say("Slots on C2 after 6 pm at the second one today");
    expect((await say("Can I pay with UPI?")).r.text).toBe(TEMPLATES.PAYMENT_METHODS);
    expect((await say("and cards?")).r.meta.preRouted).toBe("payment_methods");
    const next = await say("What about tomorrow?");
    expect([next.asked.chargerIndex, next.listed]).toEqual([1, ["18:00", "19:00", "22:00"]]);
  });
});

describe("asking instead of guessing", () => {
  const AM_OR_PM = TEMPLATES.AM_OR_PM;

  it.each([
    ["Slots after 6 at the second one today?", AM_OR_PM],
    ["Any slots after work at the second one today?", TEMPLATES.WHAT_TIME],
    ["Slots for C2 at the second one today?", TEMPLATES.WHICH_C],
    ["Free slots today at the second one, C2", TEMPLATES.WHICH_C],
  ])("%j on a first request reads no slots and asks", async (text, question) => {
    const { say, mocks } = chat(...slotsCall(2, "today"));
    const { r } = await say(text);
    expect([r.outcome, r.text]).toEqual(["clarification", question]);
    expect(mocks.bookingSlots).not.toHaveBeenCalled();
    expect(r.state.pendingSlots).toMatchObject({ stationId: S2 });
  });

  it.each([
    ["pm", ["18:00", "19:00", "22:00"], "starting from 6:00 pm"],
    ["6 pm", ["18:00", "19:00", "22:00"], "starting from 6:00 pm"],
    ["in the evening", ["18:00", "19:00", "22:00"], "starting from 6:00 pm"],
    ["am", ["09:00", "12:30", "16:00", "18:00", "19:00", "22:00"], "starting from 6:00 am"],
    ["after 7 pm", ["19:00", "22:00"], "starting from 7:00 pm"],
    ["any time", HOURS, undefined],
  ])("answering %j completes the lookup, with no model call", async (reply, listed, filter) => {
    const { say, llm } = chat(...slotsCall(2, "today"));
    await say("Slots after 6 at the second one today?");
    const calls = llm.requests.length;
    const next = await say(reply);
    expect([next.asked.stationId, next.asked.date, next.listed, next.card?.timeFilter]).toEqual([S2, "today", listed, filter]);
    expect([llm.requests.length, next.r.state.pendingSlots]).toEqual([calls, undefined]);
  });

  it.each([
    ["after 5 pm", "starting from 5:00 pm"],
    ["this evening", "starting from 5:00 pm and before 9:00 pm"],
  ])("after 'after work', %j answers it", async (reply, filter) => {
    const { say } = chat(...slotsCall(2, "today"));
    await say("Slots after work at the second one today?");
    expect((await say(reply)).card?.timeFilter).toBe(filter);
  });

  it.each([
    ["charger", 1],
    ["the charger please", 1],
    ["charger C2", 1],
    ["my car", undefined],
    ["it's my car", undefined],
    ["all chargers", undefined],
  ])("after asking about C2, %j settles it", async (reply, chargerIndex) => {
    const { say } = chat(...slotsCall(2, "today"));
    await say("Slots for C2 at the second one today?");
    expect((await say(reply)).asked.chargerIndex).toBe(chargerIndex);
  });

  it("asks about the charger, then about the time, and keeps the first answer", async () => {
    const { say } = chat(...slotsCall(2, "today"));
    expect((await say("Slots for C2 after 6 at the second one today?")).r.text).toBe(TEMPLATES.WHICH_C);
    expect((await say("charger")).r.text).toBe(AM_OR_PM);
    const done = await say("pm");
    expect([done.asked.chargerIndex, done.listed]).toEqual([1, ["18:00", "19:00", "22:00"]]);
  });

  it("a follow-up asks too, keeping the station, day and charger", async () => {
    const { say, mocks } = chat(...slotsCall(2, "today"));
    await say("Slots on C2 at the second one today");
    expect((await say("What about after 6?")).r.text).toBe(AM_OR_PM);
    expect(mocks.bookingSlots).toHaveBeenCalledTimes(1);
    const done = await say("pm");
    expect([done.asked.stationId, done.asked.chargerIndex, done.listed]).toEqual([S2, 1, ["18:00", "19:00", "22:00"]]);
  });

  it.each(["Thanks!", "Can I pay with UPI?", "Has my payment gone through?", "How do I cancel my walk-in?"])("%j in between leaves the question open: 'pm' still answers it", async (other) => {
    const { say } = chat(...slotsCall(2, "today"), says("You're welcome."));
    await say("Slots after 6 at the second one today?");
    expect((await say(other)).r.state.pendingSlots).toMatchObject({ skipped: 1 });
    const done = await say("pm");
    expect([done.asked.stationId, done.listed, done.r.state.pendingSlots]).toEqual([S2, ["18:00", "19:00", "22:00"], undefined]);
  });

  it("survives two other messages, not three", async () => {
    for (const [others, reads] of [
      [2, 1],
      [3, 0],
    ] as const) {
      const { say, mocks } = chat(...slotsCall(2, "today"), says("Sure."), says("Sure."), says("Sure."), says("Sure."));
      await say("Slots after 6 at the second one today?");
      for (let i = 0; i < others; i++) await say("Thanks!");
      await say("pm");
      expect(mocks.bookingSlots).toHaveBeenCalledTimes(reads);
    }
  });

  it.each(["Compare the first two stations.", "What slots are free tomorrow at the third one?"])("%j closes it: a later 'pm' answers nothing", async (other) => {
    const { say, mocks } = chat(...slotsCall(2, "today"), calls(call("compare_stations", { stations: [1, 2] })), says("Here you go."));
    await say("Slots after 6 at the second one today?");
    await say(other);
    const reads = mocks.bookingSlots.mock.calls.length;
    const late = await say("pm");
    expect(late.r.state.pendingSlots).toBeUndefined();
    expect(mocks.bookingSlots).toHaveBeenCalledTimes(reads);
  });

  it.each(["What car am I using?", "Which car am I on?", "Which connector does my car have?", "Tell me what vehicle I'm on", "Is my car CCS2?"])(
    "%j straight after 'charger or your car?' is a question about the car, not the answer",
    async (text) => {
      // The first turn stops at the question, so only the tool call of its script is used.
      const { say, mocks } = chat(slotsCall(2, "today")[0]!, calls(call("get_selected_vehicle", {})), says("Here you go."));
      await say("Slots for C2 at the second one today?");
      const { r } = await say(text);
      expect(r.toolRecords.map((t) => t.tool)).toEqual(["get_selected_vehicle"]);
      expect(r.text).toContain("Your selected car is");
      expect(mocks.bookingSlots).not.toHaveBeenCalled();
      // The question is still open, so the real answer completes it.
      expect((await say("my car")).asked).not.toHaveProperty("chargerIndex");
      expect(mocks.bookingSlots).toHaveBeenCalledTimes(1);
    },
  );

  it("a late answer must be a bare one: 'what car am I using?' is not 'my car'", async () => {
    const { say, mocks } = chat(...slotsCall(2, "today"), says("You're welcome."), calls(call("get_selected_vehicle", {})), says("Here you go."));
    await say("Slots for C2 at the second one today?");
    await say("Thanks!");
    expect((await say("What car am I using?")).r.state.pendingSlots).toMatchObject({ skipped: 2 });
    expect(mocks.bookingSlots).not.toHaveBeenCalled();
    expect((await say("my car")).asked).not.toHaveProperty("chargerIndex");
    expect(mocks.bookingSlots).toHaveBeenCalledTimes(1);
  });

  it("a late answer is refused after ten minutes, or once another station is selected on the map", async () => {
    for (const change of ["age", "selection"] as const) {
      const { say, mocks } = chat(...slotsCall(2, "today"), says("You're welcome."), says("Sure."));
      await say("Slots after 6 at the second one today?");
      const { r } = await say("Thanks!");
      if (change === "age") r.state.pendingSlots!.at = new Date(Date.now() - 11 * 60_000);
      else r.state.selectedStation = { stationId: S3, name: "Fort Kochi Fast" };
      await say("pm");
      expect(mocks.bookingSlots).not.toHaveBeenCalled();
    }
  });
});

describe('"what about C2?"', () => {
  it("is the charger when the slot list just shown has it", async () => {
    const { say, llm } = chat(...slotsCall(2, "today"));
    await say("What slots are free today at the second one?");
    const modelCalls = llm.requests.length;
    expect((await say("What about C2?")).asked.chargerIndex).toBe(1);
    expect((await say("how about C1?")).asked.chargerIndex).toBe(0);
    expect(llm.requests.length).toBe(modelCalls);
  });

  it.each(["What about C3?", "what about C2 at the third one?"])("%j names no charger listed there, so it asks and reads nothing", async (text) => {
    const { say, mocks } = chat(...slotsCall(2, "today"));
    await say("What slots are free today at the second one?");
    const { r } = await say(text);
    expect([r.outcome, r.text]).toEqual(["clarification", TEMPLATES.WHICH_C]);
    expect(mocks.bookingSlots).toHaveBeenCalledTimes(1);
  });

  it("after a list narrowed to one charger, reads which others the station has before deciding", async () => {
    const { say, mocks } = chat(...slotsCall(2, "today"));
    await say("Slots on C2 at the second one today");
    expect((await say("what about C1?")).asked.chargerIndex).toBe(0);
    expect(mocks.bookingSlots.mock.calls.map((c) => (c[1] as { chargerIndex?: number }).chargerIndex)).toEqual([1, undefined, 0]);
    expect((await say("what about C2?")).asked.chargerIndex).toBe(1);
    expect(mocks.bookingSlots).toHaveBeenCalledTimes(4); // C2 is already known: no extra read
  });

  it("a number missing from the list is asked about even when a higher one is listed", async () => {
    const { say, mocks } = chat(...slotsCall(2, "today"));
    mocks.bookingSlots.mockImplementationOnce(async (_c: unknown, q: { stationId: string; date: string }) => {
      const d = day(q.stationId, q.date);
      return { ...d, chargers: [d.chargers[0]!, { ...d.chargers[1]!, chargerIndex: 2 }] }; // C1 and C3 fit the car; C2 does not
    });
    await say("What slots are free today at the second one?");
    expect((await say("What about C2?")).r.text).toBe(TEMPLATES.WHICH_C);
    expect((await say("charger")).asked.chargerIndex).toBe(1);
    expect(mocks.bookingSlots).toHaveBeenCalledTimes(2);
  });

  it("asks when no slot list has been shown, and the answer completes it", async () => {
    const { say, mocks } = chat();
    expect((await say("What about C2 tomorrow?")).r.text).toContain("Which station");
    expect((await say("2")).r.text).toBe(TEMPLATES.WHICH_C);
    expect(mocks.bookingSlots).not.toHaveBeenCalled();
    expect((await say("charger")).asked.chargerIndex).toBe(1);
  });

  it.each(["on C2", "C2 only", "what about charger 2?", "what about C2 slots?"])("%j still says charger, so it is not asked", async (text) => {
    const { say } = chat(...slotsCall(2, "today"));
    await say("What slots are free today at the second one?");
    expect((await say(text)).asked.chargerIndex).toBe(1);
  });
});

describe("a new request does not inherit filters; a follow-up does", () => {
  const filtered = async () => {
    const c = chat(...slotsCall(2, "today"), ...slotsCall(2, "tomorrow"));
    await c.say("Slots on C2 after 6 pm at the second one today");
    return c;
  };

  it.each(["What about tomorrow?", "and tomorrow?", "tomorrow", "Tomorrow instead", "And the second one?"])("%j carries on", async (text) => {
    const next = await (await filtered()).say(text);
    expect([next.asked.chargerIndex, next.card?.timeFilter]).toEqual([1, "starting from 6:00 pm"]);
  });

  it.each(["Show me slots tomorrow", "slots tomorrow?"])("%j starts clean, with no model call", async (text) => {
    const c = await filtered();
    const calls = c.llm.requests.length;
    const next = await c.say(text);
    expect([next.asked.date, next.asked.chargerIndex, next.card?.timeFilter]).toEqual(["tomorrow", undefined, undefined]);
    expect(c.llm.requests.length).toBe(calls);
    // And it is the clean request that a later follow-up continues.
    expect((await c.say("What about today?")).card?.timeFilter).toBeUndefined();
  });

  it("a full question the model reads starts clean too", async () => {
    const next = await (await filtered()).say("What slots are free tomorrow at the second one?");
    expect([next.asked.chargerIndex, next.card?.timeFilter]).toEqual([undefined, undefined]);
  });
});

describe("answering which station", () => {
  it.each(["the second one", "2", "number 2"])("%j keeps the day, time and charger that were asked for", async (reply) => {
    const { say, llm } = chat();
    expect((await say("Slots on C2 after 6 pm tomorrow?")).r.outcome).toBe("clarification");
    const next = await say(reply);
    expect([next.asked.stationId, next.asked.date, next.asked.chargerIndex, next.listed]).toEqual([S2, "tomorrow", 1, ["18:00", "19:00", "22:00"]]);
    expect(llm.requests.length).toBe(0);
  });

  it("an unclear time is still asked about once the station is known", async () => {
    const { say } = chat();
    await say("slots after 6 tomorrow?");
    expect((await say("2")).r.text).toBe(TEMPLATES.AM_OR_PM);
    expect((await say("pm")).listed).toEqual(["18:00", "19:00", "22:00"]);
  });

  it("a number that was not shown is asked again, with nothing read", async () => {
    const { say, mocks } = chat();
    await say("slots after 6 pm tomorrow?");
    expect((await say("9")).r.outcome).toBe("clarification");
    expect(mocks.bookingSlots).not.toHaveBeenCalled();
  });
});
