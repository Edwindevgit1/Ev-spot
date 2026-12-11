import { describe, expect, it } from "vitest";
import { guardModelSentence } from "./groundingGuard.js";

const NAMES = ["Marine Drive Hub", "Kaloor Budget"];

describe("guardModelSentence: the model's own wording may carry no facts", () => {
  it.each(["Here's what I found for your car.", "Hello! How can I help?", "Let me know if you'd like anything else.", "Happy to help."])("accepts fact-free wording: %s", (t) => {
    expect(guardModelSentence(t, NAMES)).toEqual({ ok: true, text: t });
  });

  it.each([
    ["a price", "It costs ₹12 per unit there.", "number"],
    ["a distance in words", "The hub is only a short drive away.", "claim:drive"],
    ["availability", "There is a free charger right now.", "claim:free"],
    ["a booking claim", "Your booking is confirmed!", "claim:booking"],
    ["a payment claim", "I have paid for it from your wallet.", "claim:paid"],
    ["a ranking", "The cheapest option is great.", "claim:cheapest"],
    ["a time", "Come in the evening.", "claim:evening"],
    ["a station's name", "Kaloor Budget looks good to me.", "station_name"],
    ["a number written as digits", "I found 3 places.", "number"],
    ["a list", "- Marine Drive Hub", "formatting"],
    ["markdown", "**Here** they are", "formatting"],
    ["a link", "See http://evil.test", "link"],
    ["a long ramble", "x".repeat(300), "too_long"],
  ])("rejects %s", (_l, text, reason) => {
    expect(guardModelSentence(text, NAMES)).toEqual({ ok: false, reason });
  });

  it("tidies quotes and whitespace from an otherwise fine sentence", () => {
    expect(guardModelSentence('  "Here you go."\n', NAMES)).toEqual({ ok: true, text: "Here you go." });
  });
});

describe("guardModelSentence: deliberately strict", () => {
  it("also drops harmless sentences that use a fact word (the fixed wording covers the facts)", () => {
    expect(guardModelSentence("How can I help you today?", NAMES)).toEqual({ ok: false, reason: "claim:today" });
  });
});
