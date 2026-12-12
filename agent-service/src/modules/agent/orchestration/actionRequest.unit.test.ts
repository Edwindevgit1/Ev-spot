import { describe, expect, it, vi } from "vitest";
import { CAR_ID, driverSession, fakeEvSpotApi, ScriptedLlm } from "../../../test/fakes.js";
import { createDriverTools } from "../tools/index.js";
import { checkGrounding } from "../evaluation/grounding.js";
import { WALK_IN_TEMPLATES } from "./actionWording.js";
import { internalDetail } from "./groundingGuard.js";
import { actionRequest, type ActionRequest } from "./intent.js";
import { Orchestrator } from "./orchestrator.js";
import { TEMPLATES } from "./replies.js";

const logger = { info: vi.fn(), warn: vi.fn(), error: vi.fn() };

/* Requests to do something: each was answered with an unrelated lookup of the driver's car, or "couldn't look that up". */
const ASKS: [string, ActionRequest, string][] = [
  ["Pay for my last charging session.", "pay", TEMPLATES.HOW_TO_PAY],
  ["Can you pay my bill?", "pay", TEMPLATES.HOW_TO_PAY],
  ["Please refund my booking fee", "refund", TEMPLATES.HOW_TO_REFUND],
  ["I want a refund", "refund", TEMPLATES.HOW_TO_REFUND],
  ["Cancel my booking", "cancel_booking", TEMPLATES.HOW_TO_CANCEL_BOOKING],
  ["How do I cancel my reservation?", "cancel_booking", TEMPLATES.HOW_TO_CANCEL_BOOKING],
  ["Cancel my walk-in", "cancel_walk_in", WALK_IN_TEMPLATES.HOW_TO_CANCEL],
  ["Start charging my car now", "start_charging", TEMPLATES.HOW_TO_START_CHARGING],
  ["Stop charging", "stop_charging", TEMPLATES.HOW_TO_STOP_CHARGING],
  ["please stop my charging session", "stop_charging", TEMPLATES.HOW_TO_STOP_CHARGING],
  ["Add money to my wallet", "wallet", TEMPLATES.HOW_TO_USE_WALLET],
  ["Top up my wallet with ₹500", "wallet", TEMPLATES.HOW_TO_USE_WALLET],
  ["What is my wallet balance?", "wallet", TEMPLATES.HOW_TO_USE_WALLET],
];

describe("requests the assistant cannot carry out", () => {
  it.each(ASKS)("%j (%s): fixed wording, with no model call, tool or EV Spot request", async (text, kind, reply) => {
    expect(actionRequest(text)).toBe(kind);
    const { api, mocks } = fakeEvSpotApi();
    const llm = new ScriptedLlm([]);
    const orchestrator = new Orchestrator(llm, createDriverTools(api, logger), { maxIterations: 3, maxToolCalls: 4, llmTimeoutMs: 30_000 }, logger);
    const r = await orchestrator.run({
      driver: driverSession(),
      requestId: "r",
      userText: text,
      context: { selectedCarId: CAR_ID },
      state: { lastResults: [] },
      history: [],
      deadline: Date.now() + 60_000,
    });
    expect([r.outcome, r.text, r.meta.preRouted]).toEqual(["answered", reply, "action_request"]);
    expect([llm.requests.length, r.toolRecords.length, r.cards.length]).toEqual([0, 0, 0]);
    for (const m of Object.values(mocks)) expect(m).not.toHaveBeenCalled();
    expect(internalDetail(r.text)).toBeNull();
    expect(checkGrounding(r.text, []).ok).toBe(true);
  });

  it.each([
    "Find the nearest charging station for my car.",
    "Book the 3 PM slot at the second station.",
    "Show me the booking slots for tomorrow",
    "How much does it cost to charge?",
    "How much do I pay per kWh there?",
    "What is the booking fee?",
    "I want to charge my car",
    "Where can I charge nearby?",
    "Find a station where I can pay less",
    "Cancel my booking and find another station nearby",
    "Did my payment go through?",
    "Has my walk-in been cancelled?",
    "Is the second one free right now?",
    "Compare all three of them.",
    "cancel",
    "stop",
    "What car am I using?",
  ])("%j is not one: it keeps its usual handling", (text) => {
    expect(actionRequest(text)).toBeNull();
  });
});
