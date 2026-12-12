/* The agent cards, drawn from the real captured responses (services/fixtures), with only the fields a test changes altered. */
import { act, render, screen, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { slotsCardSchema } from "../../services/agent.schemas";
import type { ChatMessage } from "../../hooks/agentReducer";
import { messageSchema } from "../../services/agent.schemas";
import { fixture } from "../../services/fixtures/load";
import { turn } from "../../test/data";
import type { AgentCard, AvailabilityCard, ComparisonCard, SlotsCard, StationsCard } from "../../types";
import { AgentCards } from "./AgentCards";
import { computeFreshness, cardKey } from "./freshness";
import { formatSlotDay, formatSlotTime, formatTariff, slotZone } from "./format";
import { MessageBubble } from "../MessageBubble";

const noop = () => {};
const CONV = "000000000000000000000001";

/** The assistant message of a captured turn, as the app holds it (cards parsed by the real schema). */
const assistant = (name: string, n = 1): ChatMessage => ({ ...turn(CONV, n, name).assistantMessage, delivery: "sent" });
const cardOf = <T extends AgentCard["type"]>(name: string, type: T): Extract<AgentCard, { type: T }> => assistant(name).cards.find((c) => c.type === type) as Extract<AgentCard, { type: T }>;
const withCards = (m: ChatMessage, cards: AgentCard[]): ChatMessage => ({ ...m, cards });

function show(messages: ChatMessage[], resultsExpiresAt: string | null = null, only = messages.length - 1) {
  const freshness = computeFreshness(messages, resultsExpiresAt);
  const m = messages[only]!;
  return render(<AgentCards cards={m.cards} message={m} freshness={freshness} />);
}

describe("fixtures are what the cards are tested with", () => {
  it("every card type the service sends is covered by a captured turn", () => {
    const seen = new Set<string>();
    for (const n of ["turn-stations", "turn-availability", "turn-slots", "turn-comparison", "turn-vehicle", "turn-vehicle-required", "turn-location-required"])
      assistant(n).cards.forEach((c) => seen.add(c.type));
    expect([...seen].sort()).toEqual(["availability", "comparison", "location_required", "slots", "stations", "vehicle", "vehicle_required"]);
  });
});

describe("station recommendation card", () => {
  it("shows each suggested station's name, address, distances, price, power and charger count, as sent", () => {
    show([assistant("turn-stations")]);
    const list = screen.getByRole("list", { name: "Suggested stations" });
    const first = within(list).getAllByRole("listitem")[0]!;
    expect(first.textContent).toContain("Marine Drive Hub");
    expect(first.textContent).toContain("Kochi");
    expect(first.textContent).toContain("1.3 km straight line");
    expect(first.textContent).toContain("8 min (2.3 km) by road");
    expect(first.textContent).toContain("₹12.00/kWh");
    expect(first.textContent).toContain("1 charger");
    expect(first.textContent).toContain("up to 50 kW");
    expect(first.textContent).toContain("Owner reports");
  });
  it("keeps the server's order and numbers", () => {
    show([assistant("turn-stations")]);
    const names = within(screen.getByRole("list", { name: "Suggested stations" }))
      .getAllByRole("listitem")
      .map((li) => li.querySelector("p")!.textContent);
    expect(names).toEqual(["Marine Drive Hub", "Kaloor Budget", "Fort Kochi Fast"]);
  });
  it("is a suggestion, never a booking", () => {
    show([assistant("turn-stations")]);
    expect(screen.getByText(/Suggestions only, nothing is booked/)).toBeTruthy();
    expect(screen.queryByRole("button")).toBeNull(); // no booking, walk-in or select actions in this phase
    expect(screen.queryByRole("link")).toBeNull();
  });
  it("shows the search scope the server states and the availability notice", () => {
    const card = cardOf("turn-stations", "stations");
    show([assistant("turn-stations")]);
    expect(screen.getByText(card.searchScope.note)).toBeTruthy();
    if (card.availabilityNotice) expect(screen.getByText(card.availabilityNotice)).toBeTruthy();
  });
  it("says when nothing matched everything and these are the closest alternatives", () => {
    show([assistant("turn-stations-unmet")]);
    expect(screen.getByText(/closest alternatives/)).toBeTruthy();
  });
  it("copes with missing optional fields: no route, no power, no address, no checked time", () => {
    const card = structuredClone(cardOf("turn-stations", "stations")) as StationsCard;
    const row = card.stations[0]!;
    row.drivingRoute = null;
    delete (row as { maxCompatiblePowerKw?: number }).maxCompatiblePowerKw;
    row.address = "";
    delete (card as { checkedAt?: string }).checkedAt;
    show([withCards(assistant("turn-stations"), [card])]);
    const first = within(screen.getByRole("list", { name: "Suggested stations" })).getAllByRole("listitem")[0]!;
    expect(first.textContent).not.toContain("by road");
    expect(first.textContent).not.toContain("up to");
    expect(first.textContent).toContain("Marine Drive Hub");
    expect(screen.queryByText(/^Checked/)).toBeNull();
  });
  it("an empty list says so instead of drawing nothing", () => {
    const card = { ...structuredClone(cardOf("turn-stations", "stations")), stations: [] } as StationsCard;
    show([withCards(assistant("turn-stations"), [card])]);
    expect(screen.getByText("No stations to show.")).toBeTruthy();
  });
  it("does not say 'likely free' for a station whose recorded chargers are all busy", () => {
    show([assistant("turn-stations")]);
    const first = within(screen.getByRole("list", { name: "Suggested stations" })).getAllByRole("listitem")[0]!;
    expect(first.textContent).toContain("session or booking on every fitting charger");
    expect(first.textContent).not.toContain("with no session or booking.");
  });
});

describe("charger availability card", () => {
  it("shows recorded state in words, never as live or verified, with the server's notice and check time", () => {
    const card = cardOf("turn-availability", "availability");
    show([assistant("turn-availability")]);
    const text = document.body.textContent!;
    expect(text).toContain("EV Spot's records, not a live reading from the charger");
    expect(text).toContain(card.notice);
    expect(text).toContain("No session or booking recorded");
    expect(text).toContain("Records checked");
    expect(text).not.toMatch(/verified|guaranteed|live availability|is available now/i);
    expect(screen.getByText("Owner reports", { exact: false })).toBeTruthy();
  });
  it("keeps free, in use and reserved apart, with the recorded reason", () => {
    const card = structuredClone(cardOf("turn-availability", "availability")) as AvailabilityCard;
    const ch = card.stations[0]!.chargers;
    ch[0]!.recordedOccupancy = "free";
    ch[1]!.recordedOccupancy = "in_use";
    ch[1]!.occupancyReason = "walk_in_session";
    ch.push({ ...ch[0]!, chargerId: "EVS-d2-C3", chargerIndex: 2, recordedOccupancy: "reserved", occupancyReason: "booking_slot_now" });
    show([withCards(assistant("turn-availability"), [card])]);
    const rows = within(screen.getByRole("list", { name: /Chargers at/ }))
      .getAllByRole("listitem")
      .map((r) => r.textContent!);
    expect(rows[0]).toContain("No session or booking recorded");
    expect(rows[1]).toContain("Session recorded (in use)");
    expect(rows[1]).toContain("walk-in session");
    expect(rows[2]).toContain("Booking recorded (reserved)");
    expect(rows[2]).toContain("a booking covers this time");
  });
  it("shows the owner's status apart from the recorded state, and whether a charger fits the car", () => {
    show([assistant("turn-availability")]);
    expect(screen.getByText("Busy")).toBeTruthy(); // the owner's own status: Kaloor Budget is 'busy' while its chargers have no session recorded
    expect(screen.getByText("Fits your car")).toBeTruthy();
    expect(screen.getByText("Does not fit your car")).toBeTruthy();
  });
  it("says so when stations could not be checked, and infers nothing from missing data", () => {
    const card = { ...structuredClone(cardOf("turn-availability", "availability")), unavailableStationIds: ["x"] } as AvailabilityCard;
    card.stations[0]!.chargers = [];
    show([withCards(assistant("turn-availability"), [card])]);
    expect(screen.getByText("One station could not be checked.")).toBeTruthy();
    expect(screen.getByText("No chargers are listed for this station.")).toBeTruthy();
  });
});

describe("booking slots card", () => {
  it("writes slot times in the card's own zone, not UTC and not the browser's", () => {
    show([assistant("turn-slots")]);
    const items = within(screen.getByRole("list", { name: /Free slots for/ })).getAllByRole("listitem");
    expect(items[0]!.textContent).toMatch(/3:00\s?pm\s–\s4:00\s?pm/i); // 09:30Z is 15:00 in Kolkata
    expect(items[0]!.textContent).not.toContain("9:30");
    expect(items[0]!.querySelector("time")!.getAttribute("datetime")).toBe("2026-12-11T09:30:00.000Z");
    expect(screen.getByText(/times in Asia\/Kolkata time/)).toBeTruthy();
  });
  it("uses another zone when the card says so, and UTC (named) when the zone is unknown", () => {
    expect(formatSlotTime("2026-12-11T09:30:00.000Z", "America/New_York")).toMatch(/4:30\s?am/i);
    expect(formatSlotTime("2026-12-11T09:30:00.000Z", "Not/AZone")).toMatch(/9:30\s?am/i);
    expect(slotZone("Not/AZone")).toBe("UTC");
    const card = { ...structuredClone(cardOf("turn-slots", "slots")), timeZone: "Not/AZone" } as SlotsCard;
    show([withCards(assistant("turn-slots"), [card])]);
    expect(screen.getByText(/times in UTC time/)).toBeTruthy(); // says so, instead of crashing or guessing
  });
  it("the day is the card's own day, whatever the browser's zone", () => {
    expect(formatSlotDay("2026-12-11")).toMatch(/Fri, 11 Dec,? 2026/);
    expect(formatSlotDay("2026-01-01")).toMatch(/Thu, 1 Jan,? 2026/);
  });
  it("lists only the slots it was given and says what the server left out; no booking action", () => {
    show([assistant("turn-slots")]);
    expect(within(screen.getByRole("list", { name: /Free slots for/ })).getAllByRole("listitem")).toHaveLength(2);
    expect(screen.getByText(/14 already booked/)).toBeTruthy();
    expect(screen.queryByRole("button")).toBeNull();
    expect(screen.getByText(/Slots can be taken at any moment/)).toBeTruthy();
  });
  it("says so for a charger with no free slots, and omits a missing station name or power", () => {
    const card = structuredClone(cardOf("turn-slots", "slots")) as SlotsCard;
    delete (card as { stationName?: string }).stationName;
    delete (card.chargers[0] as { powerKw?: number }).powerKw;
    card.chargers[0]!.slots = [];
    show([withCards(assistant("turn-slots"), [card])]);
    expect(screen.getByRole("heading", { name: "Free slots" })).toBeTruthy();
    expect(screen.getByText("No free slots listed.")).toBeTruthy();
  });
  it("says when only a time of day is listed, including when nothing is free in it", () => {
    const card = { ...(structuredClone(cardOf("turn-slots", "slots")) as SlotsCard), timeFilter: "starting from 6:00 pm" };
    card.chargers[0]!.slots = [];
    show([withCards(assistant("turn-slots"), [card])]);
    expect(screen.getByText(/starting from 6:00 pm only/)).toBeTruthy();
    expect(screen.getByText("No free slots listed in that time.")).toBeTruthy();
  });
  it("keeps the time filter when the card is read from the service", () => {
    const card = { ...(structuredClone(cardOf("turn-slots", "slots")) as SlotsCard), timeFilter: "starting before 10:00 am" };
    expect(slotsCardSchema.parse(card).timeFilter).toBe("starting before 10:00 am");
  });
  it("shows when the list was made, so an old card is not read as current", () => {
    const m = assistant("turn-slots");
    show([m]);
    expect(
      screen
        .getByText(/^Listed/)
        .querySelector("time")!
        .getAttribute("datetime"),
    ).toBe(m.createdAt);
  });
});

describe("station comparison card", () => {
  it("shows the server's values and 'best at' labels, and says only the asked-about stations were compared", () => {
    const card = cardOf("turn-comparison", "comparison");
    show([assistant("turn-comparison")]);
    expect(screen.getByText(/Only the stations you asked about, not every EV Spot station/)).toBeTruthy();
    expect(screen.getByText(card.bestScope)).toBeTruthy();
    const rows = within(screen.getByRole("list", { name: "Compared stations" }))
      .getAllByRole("listitem", { hidden: false })
      .filter((li) => li.querySelector("dl"));
    expect(rows[0]!.textContent).toContain("₹12.00/kWh");
    const labels = within(screen.getAllByRole("list", { name: "Best at" })[0]!).getAllByRole("listitem");
    expect(labels.length).toBeGreaterThan(0);
  });
  it("labels come from the server's ids: changing them moves the label, nothing is recomputed", () => {
    const card = structuredClone(cardOf("turn-comparison", "comparison")) as ComparisonCard;
    const b = card.stations[1]!;
    card.best = { nearest: b.stationId, cheapest: null, fastest: null, nearestLikelyAvailable: null };
    show([withCards(assistant("turn-comparison"), [card])]);
    const all = screen.getAllByRole("list", { name: "Best at" });
    expect(all).toHaveLength(1);
    expect(all[0]!.textContent).toBe("Nearest");
  });
  it("a station that cannot be compared, with no name, is shown as such without inventing a name", () => {
    show([assistant("turn-comparison-partial")]);
    expect(screen.getByText("Station name unavailable")).toBeTruthy();
    expect(screen.getByText(/Not compared: /)).toBeTruthy();
    expect(screen.getByText(/could not be compared/)).toBeTruthy();
  });
});

describe("vehicle, vehicle-required and location-required cards", () => {
  it("vehicle: shows the car and what EV Spot does not record", () => {
    const card = cardOf("turn-vehicle", "vehicle");
    show([assistant("turn-vehicle")]);
    expect(screen.getByRole("heading", { name: card.vehicle.nickname })).toBeTruthy();
    if (card.notRecordedByEvSpot.length) expect(screen.getByText(/EV Spot does not record/)).toBeTruthy();
  });
  it("vehicle required: tells the driver what to do, lists their cars, and has no fake control", () => {
    show([assistant("turn-vehicle-required")]);
    expect(screen.getByText(/car menu at the top of the map/)).toBeTruthy();
    expect(screen.getByRole("list", { name: "Your cars" }).textContent).toContain("Nexon");
    expect(screen.queryByRole("button")).toBeNull();
  });
  it("vehicle required with no cars says to add one", () => {
    const card = { type: "vehicle_required" as const, cars: [] };
    show([withCards(assistant("turn-vehicle-required"), [card])]);
    expect(screen.getByText(/no car saved yet/)).toBeTruthy();
  });
  it("location required: says what to do, with no fake control", () => {
    show([assistant("turn-location-required")]);
    expect(screen.getByRole("heading", { name: "Your location is needed" })).toBeTruthy();
    expect(screen.queryByRole("button")).toBeNull();
  });
});

describe("unknown and malformed cards (the schema boundary)", () => {
  const raw = (cards: unknown[]) => messageSchema.parse({ id: "a".repeat(24), role: "assistant", text: "Some text.", createdAt: "2026-12-10T06:00:00.000Z", cards });
  const chat = (m: ReturnType<typeof raw>): ChatMessage => ({ ...m, delivery: "sent" });

  it("an unknown type is left out; the valid card and the text still show; the driver is told", () => {
    const loc = { type: "location_required" };
    const m = chat(raw([{ type: "hologram", x: 1 }, loc]));
    expect(m.cards).toHaveLength(1);
    expect(m.cardIssues[0]).toMatchObject({ kind: "unknown_type", cardType: "hologram" });
    render(<MessageBubble message={m} renderCards={(cards, msg) => <AgentCards cards={cards} message={msg} freshness={new Map()} />} onRetry={noop} onDiscard={noop} onMoveToNewChat={noop} />);
    expect(screen.getByText("Some text.")).toBeTruthy();
    expect(screen.getByRole("heading", { name: "Your location is needed" })).toBeTruthy();
    expect(screen.getByText(/could not be shown as a card/)).toBeTruthy();
  });
  it("a malformed known card is dropped and does not crash the list; a message with only bad cards shows its text and the note", () => {
    const bad = { type: "slots", stationId: "x", date: "11/12/2026", timeZone: "Asia/Kolkata", chargers: [] };
    const m = chat(raw([bad]));
    expect(m.cards).toHaveLength(0);
    expect(m.cardIssues[0]).toMatchObject({ kind: "invalid", cardType: "slots" });
    render(<MessageBubble message={m} renderCards={(cards, msg) => <AgentCards cards={cards} message={msg} freshness={new Map()} />} onRetry={noop} onDiscard={noop} onMoveToNewChat={noop} />);
    expect(screen.getByText("Some text.")).toBeTruthy();
    expect(screen.getByText(/could not be shown as a card/)).toBeTruthy();
  });
  it("a card type the component does not handle draws nothing and does not throw", () => {
    const m = chat(raw([]));
    const odd = { type: "future_card" } as unknown as AgentCard;
    expect(() => render(<AgentCards cards={[odd]} message={{ ...m, cards: [odd] }} freshness={new Map()} />)).not.toThrow();
  });
});

describe("message text and cards together", () => {
  it("the reply text is kept, with its cards under it", () => {
    const m = assistant("turn-stations");
    render(
      <MessageBubble
        message={m}
        renderCards={(cards, msg) => <AgentCards cards={cards} message={msg} freshness={computeFreshness([msg], null)} />}
        onRetry={noop}
        onDiscard={noop}
        onMoveToNewChat={noop}
      />,
    );
    expect(screen.getByText(/Here's what I found for your car/, { exact: false })).toBeTruthy();
    expect(screen.getByRole("region", { name: "Suggested stations" })).toBeTruthy();
  });
  it("a plain message has no card area", () => {
    const m = { ...assistant("turn-conversational"), cards: [] };
    const { container } = render(<MessageBubble message={m} renderCards={() => <div data-testid="x" />} onRetry={noop} onDiscard={noop} onMoveToNewChat={noop} />);
    expect(container.querySelector("[data-testid=x]")).toBeNull();
  });
});

describe("expiry and superseded results", () => {
  const T0 = Date.UTC(2026, 11, 10, 6, 0, 0);
  beforeEach(() => vi.useFakeTimers({ now: T0 }));
  afterEach(() => vi.useRealTimers());
  const section = () => screen.getByRole("region", { name: "Suggested stations" });

  it("a list inside the server's expiry is current: no stale note", () => {
    show([assistant("turn-stations")], new Date(T0 + 60_000).toISOString());
    expect(section().getAttribute("data-staleness")).toBe("current");
    expect(screen.queryByText(/expired/)).toBeNull();
  });
  it("a list past the server's expiry is shown as expired, without availability claims", () => {
    show([assistant("turn-stations")], new Date(T0 - 1000).toISOString());
    expect(section().getAttribute("data-staleness")).toBe("expired");
    expect(screen.getByRole("status").textContent).toContain("These results have expired");
    expect(section().textContent).not.toContain("Owner reports");
    expect(section().textContent).toContain("Marine Drive Hub"); // history is kept
  });
  it("becomes expired by itself when the server's time arrives, using the server's time only", () => {
    show([assistant("turn-stations")], new Date(T0 + 5000).toISOString());
    expect(section().getAttribute("data-staleness")).toBe("current");
    act(() => void vi.advanceTimersByTime(4999));
    expect(section().getAttribute("data-staleness")).toBe("current");
    act(() => void vi.advanceTimersByTime(2));
    expect(section().getAttribute("data-staleness")).toBe("expired");
  });
  it("a null expiry claims no expiry at all", () => {
    show([assistant("turn-stations")], null);
    act(() => void vi.advanceTimersByTime(24 * 3600_000));
    expect(section().getAttribute("data-staleness")).toBe("current");
  });
  it("a newer station search supersedes the older list; only the newest carries the expiry", () => {
    const older = assistant("turn-stations", 1);
    const newer = assistant("turn-stations-cheapest", 2);
    const f = computeFreshness([older, newer], "2026-12-10T06:30:00.000Z");
    expect(f.get(cardKey(older.id, 0))).toEqual({ superseded: true, expiresAt: null });
    expect(f.get(cardKey(newer.id, 0))).toEqual({ superseded: false, expiresAt: "2026-12-10T06:30:00.000Z" });
    show([older, newer], "2026-12-10T06:30:00.000Z", 0);
    expect(section().getAttribute("data-staleness")).toBe("superseded");
    expect(screen.getByRole("status").textContent).toContain("A newer one replaced it");
  });
  it("superseded wins over expired, and the old text and facts are still there", () => {
    const older = assistant("turn-stations", 1);
    const newer = assistant("turn-stations-cheapest", 2);
    show([older, newer], new Date(T0 - 1).toISOString(), 0);
    expect(section().getAttribute("data-staleness")).toBe("superseded");
  });
  it("an expired list is stale but is not 'superseded'; availability and slot cards carry no invented expiry", () => {
    const m = [assistant("turn-availability", 1), assistant("turn-slots", 2)];
    const f = computeFreshness(m, new Date(T0 - 1).toISOString());
    for (const k of f.values()) expect(k.expiresAt).toBeNull();
  });
  it("later cards of the same kind replace earlier ones only for the same station (or day, for slots)", () => {
    const a1 = assistant("turn-availability", 1);
    const a2 = assistant("turn-availability", 2);
    const s1 = assistant("turn-slots", 3);
    const slots2 = structuredClone(cardOf("turn-slots", "slots")) as SlotsCard;
    const s2 = withCards(assistant("turn-slots", 4), [{ ...slots2, date: "2026-12-12" }]);
    const f = computeFreshness([a1, a2, s1, s2], null);
    expect(f.get(cardKey(a1.id, 0))!.superseded).toBe(true);
    expect(f.get(cardKey(a2.id, 0))!.superseded).toBe(false);
    expect(f.get(cardKey(s1.id, 0))!.superseded).toBe(false); // another day is not a replacement
    const s3 = assistant("turn-slots", 5);
    expect(computeFreshness([s1, s3], null).get(cardKey(s1.id, 0))!.superseded).toBe(true);
  });
  it("a card of another kind never supersedes, and user messages are ignored", () => {
    const user: ChatMessage = { ...turn(CONV, 9).userMessage, delivery: "sent" };
    const f = computeFreshness([assistant("turn-stations", 1), assistant("turn-availability", 2), user], null);
    expect(f.get(cardKey(assistant("turn-stations", 1).id, 0))!.superseded).toBe(false);
  });
  it("superseded slots say they may have been taken", () => {
    const s1 = assistant("turn-slots", 1);
    const s2 = assistant("turn-slots", 2);
    show([s1, s2], null, 0);
    expect(screen.getByRole("status").textContent).toContain("Slots may have been taken since.");
  });
});

describe("format helpers", () => {
  it("writes the tariff in rupees from paise", () => {
    expect(formatTariff(1200)).toBe("₹12.00/kWh");
    expect(formatTariff(950)).toBe("₹9.50/kWh");
  });
});

describe("narrow screens", () => {
  it("cards are full width, can shrink, and wrap long text instead of overflowing", () => {
    const m = assistant("turn-stations");
    const card = structuredClone(m.cards[0]) as StationsCard;
    card.stations[0]!.name = "A".repeat(200);
    card.stations[0]!.address = "B".repeat(200);
    show([withCards(m, [card])]);
    const section = screen.getByRole("region", { name: "Suggested stations" });
    expect(section.className).toContain("w-full");
    expect(section.className).toContain("min-w-0");
    expect(section.className).toContain("overflow-hidden");
    expect(screen.getByText("A".repeat(200)).className).toContain("break-words");
    expect(screen.getByText("B".repeat(200)).parentElement!.className).toContain("break-words");
  });
});

it("the captured fixtures used above exist", () => {
  for (const n of [
    "turn-stations",
    "turn-stations-unmet",
    "turn-availability",
    "turn-slots",
    "turn-comparison",
    "turn-comparison-partial",
    "turn-vehicle",
    "turn-vehicle-required",
    "turn-location-required",
    "turn-stations-cheapest",
  ])
    expect(fixture(n).status).toBe(200);
});
