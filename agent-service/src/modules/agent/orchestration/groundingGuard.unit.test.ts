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

describe("guardModelSentence: compatibility is per station, so the model may not claim it (Phase 6e.1)", () => {
  it.each([
    "Your Nexon is compatible with our charging stations.",
    "Your car is compatible with our charging stations.",
    "This vehicle works with all EV Spot chargers.",
    "Your vehicle is supported by our network.",
    "Your car will work with any station.",
    "Every EV Spot charger supports your car.",
    "That one fits your car.",
    "These stations are incompatible.",
    "Compatibility is not a problem here.",
  ])("rejects %j", (text) => {
    const g = guardModelSentence(text, NAMES);
    expect(g.ok).toBe(false);
    expect(g).toMatchObject({ reason: expect.stringMatching(/^claim:/) });
  });

  // Sentences the real model kept in the Phase 6e evaluation runs: still accepted.
  it.each([
    "Would you like to know more about any of these stations?",
    "Which one would you like to see?",
    "Would you like to see the details of these stations, or compare them?",
    "Which station would you like to see more details about?",
    "You're welcome, have a great trip!",
    "Here's what I found for your car.",
  ])("still accepts fact-free wording: %s", (text) => {
    expect(guardModelSentence(text, NAMES)).toEqual({ ok: true, text });
  });
});
