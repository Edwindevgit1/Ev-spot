/*
 * The response schemas against real captured agent-service responses (../fixtures). Valid answers parse into exactly what
 * the server sent; a missing or wrong required field is rejected; unknown cards are ignored and malformed known cards are
 * dropped with a recorded reason, while the message text and the other cards survive.
 */
import { describe, expect, it } from "vitest";
import { fixture, fixtureNames } from "./fixtures/load";
import type { AgentCard } from "../types";
import { conversationCreatedSchema, conversationDetailSchema, conversationListSchema, KNOWN_CARD_TYPES, messageSchema, parseCards, turnResponseSchema } from "./agent.schemas";

const data = (name: string): any => (fixture(name).body as any).data;
const turn = (name: string) => turnResponseSchema.parse(data(name));
const cardOf = <T extends AgentCard["type"]>(name: string, type: T) => turn(name).assistantMessage.cards.find((c) => c.type === type) as Extract<AgentCard, { type: T }>;

describe("real responses parse", () => {
  it("every turn fixture", () => {
    const turns = fixtureNames().filter((n) => n.startsWith("turn-"));
    expect(turns.length).toBe(16);
    for (const n of turns) expect(turnResponseSchema.safeParse(data(n)).success, n).toBe(true);
  });

  it("the conversation endpoints", () => {
    expect(conversationCreatedSchema.parse(data("conversation-create")).conversation.status).toBe("active");
    expect(conversationListSchema.parse(data("conversation-list")).conversations.length).toBeGreaterThan(0);
    const detail = conversationDetailSchema.parse(data("conversation-get"));
    expect(detail.messages).toHaveLength(detail.conversation.messageCount);
    expect(detail.messages.length).toBeGreaterThan(20);
    expect(detail.messages.every((m) => m.cardIssues.length === 0)).toBe(true);
  });

  it("the fixtures cover every card type the schemas know, and no other (so they stay honest)", () => {
    const seen = new Set(
      fixtureNames()
        .filter((n) => n.startsWith("turn-"))
        .flatMap((n) => data(n).assistantMessage.cards.map((c: { type: string }) => c.type)),
    );
    expect([...seen].sort()).toEqual([...KNOWN_CARD_TYPES].sort());
  });

  it("history: user messages have no cards, assistant messages keep theirs, every card type appears", () => {
    const { messages } = conversationDetailSchema.parse(data("conversation-get"));
    expect(messages.filter((m) => m.role === "user").every((m) => m.cards.length === 0)).toBe(true);
    const types = messages.filter((m) => m.role === "assistant").flatMap((m) => m.cards.map((c) => c.type));
    expect(new Set(types)).toEqual(new Set(KNOWN_CARD_TYPES));
    expect(types.slice(0, 3)).toEqual(["vehicle_required", "location_required", "stations"]);
  });
});

describe("what each card carries", () => {
  it("stations: numbered rows with every fact the server worked out, and the search scope", () => {
    const card = cardOf("turn-stations", "stations");
    expect(card.stations.map((s) => [s.position, s.name, s.straightLineKm, s.tariffPaisePerKwh, s.ownerReportedStatus, s.likelyAvailable])).toEqual([
      [1, "Marine Drive Hub", 1.3, 1200, "available", false],
      [2, "Kaloor Budget", 4, 900, "busy", false],
      [3, "Fort Kochi Fast", 4.2, 1800, "available", true],
    ]);
    expect(card.stations[0]).toMatchObject({ latitude: 9.913, longitude: 76.2, maxCompatiblePowerKw: 50, drivingRoute: { distanceKm: 2.3, durationMinutes: 8 }, recordedFreeCompatibleChargers: 0 });
    expect(card.searchScope).toEqual({ networkWide: true, note: "Searched all 3 compatible EV Spot stations." });
    expect(card.unmet).toBeNull();
    expect(card.availabilityNotice).toMatch(/no live charger telemetry/);
  });

  it("stations with nothing matching: the alternatives, with the reasons", () => {
    const card = cardOf("turn-stations-unmet", "stations");
    expect(card.unmet?.reasons[0]).toMatch(/No compatible station is within 0.5 km/);
    expect(card.stations).toHaveLength(3);
  });

  it("availability: chargers with recorded occupancy, never a verified claim, with the notice and time", () => {
    const card = cardOf("turn-availability", "availability");
    expect(card.stations[0]!.chargers.map((c) => [c.chargerId, c.connectorType, c.powerKw, c.compatibleWithCar, c.recordedOccupancy])).toEqual([
      ["EVS-d2-C1", "CCS2", 30, true, "free"],
      ["EVS-d2-C2", "Type 2", 22, false, "free"],
    ]);
    expect(card.notice).toMatch(/no live charger telemetry/);
    expect(card.checkedAt).toBe("2026-12-10T05:00:00.000Z");
  });

  it("slots: times with the zone they are in, and why other slots were left out", () => {
    const card = cardOf("turn-slots", "slots");
    expect([card.stationName, card.date, card.timeZone]).toEqual(["Marine Drive Hub", "2026-12-11", "Asia/Kolkata"]);
    expect(card.chargers[0]!.slots).toEqual([
      { startsAt: "2026-12-11T09:30:00.000Z", endsAt: "2026-12-11T10:30:00.000Z" },
      { startsAt: "2026-12-11T10:30:00.000Z", endsAt: "2026-12-11T11:30:00.000Z" },
    ]);
    expect(card.chargers[0]!.excluded).toEqual({ past: 0, beyondWindow: 0, booked: 14, driverBusy: 0 });
  });

  it("comparison: comparable rows, a row for a station that is no longer usable (no name), and the best picks", () => {
    const partial = turn("turn-comparison-partial");
    expect(partial.outcome).toBe("answered"); // this used to be a server error before the agent service was fixed
    expect(partial.assistantMessage.text).toContain("A station: Not a station you can use right now.");
    const card = cardOf("turn-comparison-partial", "comparison");
    expect(card.stations.map((s) => [s.stationId.slice(-2), s.comparable])).toEqual([
      ["d1", true],
      ["d2", true],
      ["d3", false],
    ]);
    expect(card.stations[2]).toEqual({ stationId: "64b0000000000000000000d3", comparable: false, note: "Not a station you can use right now." });
    expect(card.best).toEqual({ nearest: "64b0000000000000000000d1", cheapest: "64b0000000000000000000d2", fastest: "64b0000000000000000000d1", nearestLikelyAvailable: null });
  });

  it("vehicle, vehicle-required and location-required", () => {
    expect(cardOf("turn-vehicle", "vehicle").vehicle).toMatchObject({ nickname: "Nexon", connectorType: "CCS2", batteryKwh: 40 });
    expect(cardOf("turn-vehicle-required", "vehicle_required").cars[0]).toMatchObject({ nickname: "Nexon", connectorType: "CCS2" });
    expect(cardOf("turn-location-required", "location_required")).toEqual({ type: "location_required" });
  });

  it("a clarification is only an outcome and text: no card", () => {
    const t = turn("turn-clarification-stale");
    expect([t.outcome, t.assistantMessage.cards]).toEqual(["clarification", []]);
    expect(t.assistantMessage.text).toMatch(/out of date/);
  });

  it("the turn's other fields", () => {
    const t = turn("turn-stations");
    expect([t.outcome, t.replayed, t.meta.toolCalls, t.conversation.state.resultsCount]).toEqual(["answered", false, [{ tool: "find_compatible_stations", ok: true }], 3]);
    expect(t.userMessage.status).toBe("answered");
  });

  it("the selected station comes and goes with the map's selection", () => {
    expect(turn("turn-station-selected").conversation.state.selectedStation).toEqual({ stationId: "64b0000000000000000000d2", name: "Kaloor Budget" });
    expect(turn("turn-station-deselected").conversation.state.selectedStation).toBeUndefined();
    const after = turn("turn-selected-after-deselect");
    expect([after.outcome, after.assistantMessage.cards]).toEqual(["clarification", []]);
    expect(after.assistantMessage.text).toMatch(/No station is selected on the map/);
  });
});

describe("resultsExpiresAt: the server's own expiry for the latest list", () => {
  const MINUTE = 60_000;
  it("is the results time plus the server's limit, and null before there is a list", () => {
    const { conversation } = turn("turn-stations");
    expect(conversation.state.resultsAt).toBeDefined();
    expect(Date.parse(conversation.state.resultsExpiresAt!) - Date.parse(conversation.state.resultsAt!)).toBe(30 * MINUTE);
    expect(conversationCreatedSchema.parse(data("conversation-create")).conversation.state).toEqual({ resultsCount: 0, resultsExpiresAt: null });
  });

  it("is present in the conversation list and history too", () => {
    expect(conversationListSchema.parse(data("conversation-list")).conversations[0]!.state.resultsExpiresAt).toMatch(/Z$/);
    expect(conversationDetailSchema.parse(data("conversation-get")).conversation.state.resultsExpiresAt).toMatch(/Z$/);
  });

  it("must be stated (a time or null): a response without it is rejected, and so is one that is not a time", () => {
    const missing = data("turn-stations");
    delete missing.conversation.state.resultsExpiresAt;
    expect(turnResponseSchema.safeParse(missing).success).toBe(false);
    const bad = data("turn-stations");
    bad.conversation.state.resultsExpiresAt = "in half an hour";
    expect(turnResponseSchema.safeParse(bad).success).toBe(false);
    const asNull = data("turn-stations");
    asNull.conversation.state.resultsExpiresAt = null;
    expect(turnResponseSchema.parse(asNull).conversation.state.resultsExpiresAt).toBeNull();
  });
});

describe("a missing or wrong required field is rejected, not accepted", () => {
  const broken = (name: string, edit: (d: any) => void) => {
    const d = data(name);
    edit(d);
    return d;
  };

  it.each([
    ["a conversation without an id", () => broken("turn-stations", (d) => delete d.conversation.id)],
    ["a conversation with an unknown status", () => broken("turn-stations", (d) => (d.conversation.status = "archived"))],
    ["a conversation whose time is not a time", () => broken("turn-stations", (d) => (d.conversation.lastMessageAt = "yesterday"))],
    ["a message with an unknown role", () => broken("turn-stations", (d) => (d.assistantMessage.role = "system"))],
    ["a message without text", () => broken("turn-stations", (d) => delete d.assistantMessage.text)],
    ["a message without an id", () => broken("turn-stations", (d) => delete d.userMessage.id)],
    ["a turn without an outcome", () => broken("turn-stations", (d) => delete d.outcome)],
    ["a turn with an unknown outcome", () => broken("turn-stations", (d) => (d.outcome = "refused"))],
    ["a turn without the replayed flag", () => broken("turn-stations", (d) => delete d.replayed)],
    ["a turn without meta", () => broken("turn-stations", (d) => delete d.meta)],
    ["a negative message count", () => broken("turn-stations", (d) => (d.conversation.messageCount = -1))],
  ])("%s", (_l, make) => {
    expect(turnResponseSchema.safeParse(make()).success).toBe(false);
  });

  it("a conversation list that is not a list, and a detail without messages", () => {
    expect(conversationListSchema.safeParse({ conversations: "none" }).success).toBe(false);
    expect(conversationDetailSchema.safeParse({ conversation: data("conversation-create").conversation }).success).toBe(false);
    expect(conversationCreatedSchema.safeParse({}).success).toBe(false);
  });

  it("extra fields the server may add later are ignored, not rejected", () => {
    const d = data("turn-stations");
    d.futureField = 1;
    d.conversation.futureField = 1;
    d.assistantMessage.cards[0].stations[0].futureField = 1;
    const t = turnResponseSchema.parse(d);
    expect("futureField" in t.conversation).toBe(false);
    expect(t.assistantMessage.cards).toHaveLength(1);
  });
});

describe("cards: unknown ones are ignored, malformed known ones are dropped with a reason, the rest survives", () => {
  const message = (cards: unknown[]) => {
    const m = data("turn-stations").assistantMessage;
    return messageSchema.parse({ ...m, cards });
  };
  const stationsCard = () => data("turn-stations").assistantMessage.cards[0];
  const slotsCard = () => data("turn-slots").assistantMessage.cards[0];

  it("an unknown type is ignored and recorded; the text and the valid card stay", () => {
    const m = message([{ type: "notice", text: "Heads up" }, stationsCard(), { type: "future_card", anything: [1, 2, 3] }]);
    expect(m.cards.map((c) => c.type)).toEqual(["stations"]);
    expect(m.cardIssues).toEqual([
      { index: 0, kind: "unknown_type", cardType: "notice" },
      { index: 2, kind: "unknown_type", cardType: "future_card" },
    ]);
    expect(m.text).toBe(data("turn-stations").assistantMessage.text);
  });

  it("a known card missing a required field is dropped, with the field named", () => {
    const bad = stationsCard();
    delete bad.stations[1].latitude;
    const m = message([slotsCard(), bad]);
    expect(m.cards.map((c) => c.type)).toEqual(["slots"]);
    expect(m.cardIssues).toHaveLength(1);
    expect(m.cardIssues[0]).toMatchObject({ index: 1, kind: "invalid", cardType: "stations" });
    expect(m.cardIssues[0]!.detail).toMatch(/stations\.1\.latitude/);
  });

  it.each([
    ["an owner status the app has no badge for", (c: any) => (c.stations[0].ownerReportedStatus = "closed")],
    ["a latitude off the map", (c: any) => (c.stations[0].latitude = 95)],
    ["a price that is text", (c: any) => (c.stations[0].tariffPaisePerKwh = "12.00")],
    ["a negative distance", (c: any) => (c.stations[0].straightLineKm = -1)],
    ["no station id", (c: any) => delete c.stations[0].stationId],
    ["no search scope", (c: any) => delete c.searchScope],
    ["a position of 0", (c: any) => (c.stations[0].position = 0)],
    ["a checkedAt that is not a time", (c: any) => (c.checkedAt = "now")],
  ])("a stations card with %s is dropped", (_l, edit) => {
    const bad = stationsCard();
    edit(bad);
    const m = message([bad]);
    expect(m.cards).toEqual([]);
    expect(m.cardIssues[0]).toMatchObject({ kind: "invalid", cardType: "stations" });
  });

  it("an availability card without its notice or time is dropped (it must always say it is not live data)", () => {
    const noNotice = data("turn-availability").assistantMessage.cards[0];
    delete noNotice.notice;
    const noTime = data("turn-availability").assistantMessage.cards[0];
    delete noTime.checkedAt;
    expect(message([noNotice, noTime]).cardIssues.map((i) => i.kind)).toEqual(["invalid", "invalid"]);
  });

  it("a slots card with a slot that has no end, or a date that is not a date, is dropped", () => {
    const noEnd = slotsCard();
    delete noEnd.chargers[0].slots[0].endsAt;
    const badDate = slotsCard();
    badDate.date = "tomorrow";
    expect(message([noEnd, badDate]).cards).toEqual([]);
  });

  it("a comparison whose not-comparable row has no note is dropped", () => {
    const c = data("turn-comparison-partial").assistantMessage.cards[0];
    delete c.stations[2].note;
    expect(message([c]).cardIssues[0]).toMatchObject({ kind: "invalid", cardType: "comparison" });
  });

  it("entries that are not cards at all are recorded as invalid", () => {
    const m = message([null, "stations", 7, { nope: true }, stationsCard()]);
    expect(m.cards.map((c) => c.type)).toEqual(["stations"]);
    expect(m.cardIssues.map((i) => [i.index, i.kind])).toEqual([
      [0, "invalid"],
      [1, "invalid"],
      [2, "invalid"],
      [3, "invalid"],
    ]);
  });

  it("a mix keeps every valid card in its original order", () => {
    const m = message([slotsCard(), { type: "mystery" }, stationsCard(), { type: "slots" }, data("turn-vehicle").assistantMessage.cards[0]]);
    expect(m.cards.map((c) => c.type)).toEqual(["slots", "stations", "vehicle"]);
    expect(m.cardIssues.map((i) => [i.index, i.kind, i.cardType])).toEqual([
      [1, "unknown_type", "mystery"],
      [3, "invalid", "slots"],
    ]);
  });

  it("a message with no cards field at all (a user message) has none", () => {
    const { cards: _ignored, ...user } = data("turn-stations").userMessage;
    expect(messageSchema.parse(user)).toMatchObject({ cards: [], cardIssues: [] });
  });

  it("parseCards on an empty list", () => {
    expect(parseCards([])).toEqual({ cards: [], issues: [] });
  });

  it("an unknown card inside a whole turn does not fail the turn", () => {
    const d = data("turn-stations");
    d.assistantMessage.cards.push({ type: "clarification", question: "Which one?" });
    const t = turnResponseSchema.parse(d);
    expect(t.assistantMessage.cards.map((c) => c.type)).toEqual(["stations"]);
    expect(t.assistantMessage.cardIssues).toEqual([{ index: 1, kind: "unknown_type", cardType: "clarification" }]);
    expect(t.outcome).toBe("answered");
  });
});
