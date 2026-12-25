/*
 * The assistant's suggestions on the map, through the real MapHome: the real agent hook, panel, cards and station card,
 * with the map itself (WebGL, which jsdom has not got) and the network replaced.
 */
import { act, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { MemoryRouter } from "react-router";
import { beforeEach, describe, expect, it, vi } from "vitest";
import type { Station } from "../../../lib/map/map.types";

const hoisted = vi.hoisted(() => ({ role: "user" as string | null, canvas: null as null | Record<string, unknown>, stations: [] as unknown[] }));

vi.mock("../../../hooks/reduxHooks", () => ({ useAppSelector: (sel: (s: unknown) => unknown) => sel({ auth: { user: hoisted.role ? { role: hoisted.role } : null } }) }));
vi.mock("../components/MapCanvas", () => ({
  MapCanvas: (props: Record<string, unknown>) => {
    hoisted.canvas = props;
    const stations = props.stations as Station[];
    return (
      <div data-testid="canvas">
        {stations.map((s) => (
          <button key={s.id} type="button" onClick={() => (props.onSelectStation as (id: string) => void)(s.id)}>
            pin {s.id.slice(-2)}
          </button>
        ))}
      </div>
    );
  },
}));
vi.mock("../../user", () => ({ UserSidebar: () => null }));
vi.mock("../components/MapSearch", () => ({ MapSearch: () => null }));
vi.mock("../components/MapControls", () => ({ MapControls: () => null, MapModeToggle: () => null }));
vi.mock("../hooks/useStations", () => ({ useStations: () => ({ stations: hoisted.stations, status: "ready" }) }));
vi.mock("../../../lib/map/useGeolocation", () => ({ useGeolocation: () => ({ status: "ready", current: { position: [9.97, 76.28], accuracy: 20 }, locate: () => {}, locateTick: 0 }) }));
vi.mock("../hooks/useGoogleTiles", () => ({ useGoogleTiles: () => ({ url: null }) }));
vi.mock("../hooks/useRoute", () => ({ useRoute: () => ({ route: null, loading: false, error: null }) }));
vi.mock("../hooks/useFavorites", () => ({ useFavorites: () => ({ isFavorite: () => false, toggleFavorite: () => {}, saving: false }) }));
vi.mock("../../car/services/car.service", () => ({ listCars: () => Promise.resolve([]) }));
vi.mock("../../walkin/services/walkIn.service", () => ({ listWalkIns: () => Promise.resolve([]), cancelWalkIn: () => Promise.resolve(), payWalkIn: () => Promise.resolve() }));
vi.mock("../../booking/services/booking.service", () => ({ getBookings: () => Promise.resolve([]), payBooking: () => Promise.resolve(), activeBookingOf: () => null }));
vi.mock("../../wallet/services/wallet.service", () => ({ getWallet: () => Promise.resolve({ balancePaise: 0 }) }));
vi.mock("../../booking/components/BookingDialog", () => ({ BookingDialog: () => null }));
vi.mock("../../walkin/components/WalkInRequestDialog", () => ({ WalkInRequestDialog: () => null }));
vi.mock("../../agent/services/agent.service", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../../agent/services/agent.service")>()),
  listConversations: vi.fn(),
  createConversation: vi.fn(),
  getConversation: vi.fn(),
  deleteConversation: vi.fn(),
  sendMessage: vi.fn(),
}));

import * as agentService from "../../agent/services/agent.service";
import { conv, turn } from "../../agent/test/data";
import MapHome from "./MapHome";
import { rememberOpenChat } from "../../agent/lib/openChat";

const api = vi.mocked(agentService);
const D1 = "64b0000000000000000000d1";
const D2 = "64b0000000000000000000d2";
const D3 = "64b0000000000000000000d3";
const FUTURE = "2999-01-01T00:00:00.000Z";
const PAST = "2020-01-01T00:00:00.000Z";

const Home = () => (
  <MemoryRouter>
    <MapHome />
  </MemoryRouter>
);
const canvas = () =>
  hoisted.canvas as {
    stations: Station[];
    suggested: ReadonlyMap<string, number>;
    selectedStationId: string | null;
    focus: { tick: number; position: number[]; zoom?: number; bounds?: unknown } | null;
  };
const flush = () => act(async () => {});
const loadedStation = (id: string, name: string): Station => ({ id, name, position: [9.9, 76.2], status: "available", connectors: [{ type: "CCS2", powerKw: 50 }], tariffPaisePerKwh: 1200 });

/** A conversation whose history holds the captured station list, with the server's expiry for it. */
function withList(expiresAt: string | null, name = "turn-stations", n = 1) {
  const t = turn(conv(1).id, n, name);
  const conversation = { ...conv(1), state: { ...conv(1).state, resultsCount: 3, resultsExpiresAt: expiresAt } };
  api.listConversations.mockResolvedValue([conversation]);
  api.getConversation.mockResolvedValue({ conversation, messages: [t.userMessage, t.assistantMessage], actions: [] });
  return { t, conversation };
}

async function openAssistant() {
  render(<Home />);
  fireEvent.click(screen.getByRole("button", { name: "Open charging assistant" }));
  await flush();
}

const setDesktop = (desktop: boolean) =>
  vi.stubGlobal("matchMedia", (q: string) => ({
    matches: desktop && q.includes("min-width: 1024px"),
    media: q,
    addEventListener() {},
    removeEventListener() {},
    addListener() {},
    removeListener() {},
    onchange: null,
    dispatchEvent: () => false,
  }));

beforeEach(() => {
  vi.resetAllMocks();
  rememberOpenChat(conv(1).id); // as after a reload with this chat open
  hoisted.role = "user";
  hoisted.canvas = null;
  hoisted.stations = [];
  api.createConversation.mockResolvedValue(conv(1));
  setDesktop(true);
});

describe("suggestions on the map", () => {
  it("a driver with no suggestions gets the map exactly as before", async () => {
    hoisted.stations = [loadedStation("x1", "Loaded")];
    api.listConversations.mockResolvedValue([]);
    await openAssistant();
    expect(canvas().stations).toEqual(hoisted.stations);
    expect(canvas().suggested.size).toBe(0);
  });

  it("the latest unexpired station list is drawn: numbered, one marker per station, merged with the loaded stations", async () => {
    hoisted.stations = [loadedStation("x1", "Loaded elsewhere")];
    withList(FUTURE);
    await openAssistant();
    expect(canvas().stations.map((s) => s.id)).toEqual(["x1", D1, D2, D3]);
    expect([...canvas().suggested]).toEqual([
      [D1, 1],
      [D2, 2],
      [D3, 3],
    ]);
  });

  it("a suggested station the map has also loaded is one marker, and keeps the loaded copy's details", async () => {
    const own = loadedStation(D1, "Marine Drive Hub");
    hoisted.stations = [own];
    withList(FUTURE);
    await openAssistant();
    expect(canvas().stations.filter((s) => s.id === D1)).toEqual([own]);
    expect(canvas().stations).toHaveLength(3);
    expect(canvas().suggested.get(D1)).toBe(1);
  });

  it("the markers are there with the chat closed, and the map's own refreshes do not remove them", async () => {
    hoisted.stations = [loadedStation("x1", "A")];
    withList(FUTURE);
    const { rerender } = render(<Home />);
    fireEvent.click(screen.getByRole("button", { name: "Open charging assistant" }));
    await flush();
    fireEvent.click(screen.getByRole("button", { name: "Close charging assistant" }));
    hoisted.stations = [loadedStation("x2", "B")]; // the map loaded a different area
    rerender(<Home />);
    expect(canvas().stations.map((s) => s.id)).toEqual(["x2", D1, D2, D3]);
    expect(canvas().suggested.size).toBe(3);
  });

  it("an expired list is history only: its cards stay in the chat, nothing is drawn as a suggestion", async () => {
    withList(PAST);
    await openAssistant();
    expect(canvas().suggested.size).toBe(0);
    expect(canvas().stations).toEqual([]);
    expect(screen.getByRole("region", { name: "Suggested stations" }).getAttribute("data-staleness")).toBe("expired");
  });

  it("a null expiry from the server is not made into one", async () => {
    withList(null);
    await openAssistant();
    expect(canvas().suggested.size).toBe(3);
  });

  it("a newer list replaces the older one, on the map and in the cards", async () => {
    withList(FUTURE);
    await openAssistant();
    const next = turn(conv(1).id, 9, "turn-stations-cheapest");
    api.sendMessage.mockResolvedValue({ ...next, conversation: { ...next.conversation, state: { ...next.conversation.state, resultsExpiresAt: FUTURE } } });
    fireEvent.change(screen.getByRole("textbox", { name: "Message the charging assistant" }), { target: { value: "cheapest" } });
    fireEvent.keyDown(screen.getByRole("textbox", { name: "Message the charging assistant" }), { key: "Enter" });
    await flush();
    const cards = screen.getAllByRole("region", { name: "Suggested stations" });
    expect(cards.map((c) => c.getAttribute("data-staleness"))).toEqual(["superseded", "current"]);
    const newest = next.assistantMessage.cards.find((c) => c.type === "stations")!;
    expect(canvas().suggested.size).toBe((newest as { stations: unknown[] }).stations.length);
    // the older card has no map buttons any more; only the current one does
    expect(within(cards[0]!).queryByRole("button")).toBeNull();
    expect(within(cards[1]!).getAllByRole("button", { name: /on the map/ }).length).toBeGreaterThan(0);
  });

  it("an older list is not brought back when the newest answer has no stations", async () => {
    withList(FUTURE);
    await openAssistant();
    const next = turn(conv(1).id, 9, "turn-stations");
    const empty = { ...next.assistantMessage, cards: next.assistantMessage.cards.map((c) => (c.type === "stations" ? { ...c, stations: [] } : c)) };
    api.sendMessage.mockResolvedValue({ ...next, assistantMessage: empty, conversation: { ...next.conversation, state: { ...next.conversation.state, resultsExpiresAt: FUTURE } } });
    fireEvent.change(screen.getByRole("textbox", { name: "Message the charging assistant" }), { target: { value: "within 1 m" } });
    fireEvent.keyDown(screen.getByRole("textbox", { name: "Message the charging assistant" }), { key: "Enter" });
    await flush();
    expect(canvas().suggested.size).toBe(0);
  });

  it("an owner or admin gets no assistant and no suggestions", async () => {
    hoisted.role = "owner";
    render(<Home />);
    expect(screen.queryByRole("button", { name: /charging assistant/ })).toBeNull();
    expect(canvas().suggested.size).toBe(0);
  });
});

describe("selecting", () => {
  it("choosing a suggestion in the chat selects that station on the map, frames it, and opens the usual station card", async () => {
    withList(FUTURE);
    await openAssistant();
    fireEvent.click(screen.getByRole("button", { name: "Show Kaloor Budget on the map" }));
    expect(canvas().selectedStationId).toBe(D2);
    expect(canvas().focus).toMatchObject({ position: [9.94, 76.2], zoom: 15 });
    expect(screen.getByRole("heading", { name: "Kaloor Budget" })).toBeTruthy();
    expect(screen.getByRole("button", { name: "Show Kaloor Budget on the map" }).getAttribute("aria-pressed")).toBe("true");
    expect(screen.getByRole("button", { name: "Show Marine Drive Hub on the map" }).getAttribute("aria-pressed")).toBe("false");
  });

  it("tapping a suggested pin selects it, and the card in the chat shows it as selected (one selection, held by the map)", async () => {
    withList(FUTURE);
    await openAssistant();
    fireEvent.click(screen.getByRole("button", { name: "pin d3" }));
    expect(canvas().selectedStationId).toBe(D3);
    expect(screen.getByRole("button", { name: "Show Fort Kochi Fast on the map" }).getAttribute("aria-pressed")).toBe("true");
    // closing the station card clears it in the chat too
    fireEvent.click(screen.getByRole("button", { name: "Close station" }));
    expect(screen.getByRole("button", { name: "Show Fort Kochi Fast on the map" }).getAttribute("aria-pressed")).toBe("false");
  });

  it("an ordinary pin still selects as before", async () => {
    hoisted.stations = [loadedStation("x1", "Plain Station")];
    api.listConversations.mockResolvedValue([]);
    await openAssistant();
    fireEvent.click(screen.getByRole("button", { name: "pin x1" }));
    expect(canvas().selectedStationId).toBe("x1");
    expect(screen.getByRole("heading", { name: "Plain Station" })).toBeTruthy();
    expect(screen.getByRole("button", { name: "Book a slot" })).toBeTruthy();
  });

  it("a suggestion the map has not loaded shows what the card supplied, without booking or walk-in (it has no connector list yet)", async () => {
    withList(FUTURE);
    await openAssistant();
    fireEvent.click(screen.getByRole("button", { name: "Show Kaloor Budget on the map" }));
    expect(screen.queryByRole("button", { name: "Book a slot" })).toBeNull();
    expect(screen.queryByRole("button", { name: "Walk here" })).toBeNull();
    expect(screen.getByRole("link", { name: /Get directions/i })).toBeTruthy();
  });

  it("once the map loads that station, the card upgrades to the full one with its booking button", async () => {
    withList(FUTURE);
    const { rerender } = render(<Home />);
    fireEvent.click(screen.getByRole("button", { name: "Open charging assistant" }));
    await flush();
    fireEvent.click(screen.getByRole("button", { name: "Show Kaloor Budget on the map" }));
    expect(screen.queryByRole("button", { name: "Book a slot" })).toBeNull();
    hoisted.stations = [loadedStation(D2, "Kaloor Budget")];
    rerender(<Home />);
    expect(screen.getByRole("button", { name: "Book a slot" })).toBeTruthy();
  });

  it("selecting never books, starts a walk-in, or sends anything to the agent", async () => {
    withList(FUTURE);
    await openAssistant();
    fireEvent.click(screen.getByRole("button", { name: "Show Marine Drive Hub on the map" }));
    expect(api.sendMessage).not.toHaveBeenCalled();
  });

  it("the selected station is what the assistant is told with the next message", async () => {
    withList(FUTURE);
    await openAssistant();
    fireEvent.click(screen.getByRole("button", { name: "Show Marine Drive Hub on the map" }));
    api.sendMessage.mockResolvedValue(turn(conv(1).id, 9, "turn-conversational"));
    const box = screen.getByRole("textbox", { name: "Message the charging assistant" });
    fireEvent.change(box, { target: { value: "is it free?" } });
    fireEvent.keyDown(box, { key: "Enter" });
    await flush();
    expect(api.sendMessage.mock.calls[0]![1].context.selectedStationId).toBe(D1);
  });

  it("'Show all' frames every suggestion", async () => {
    withList(FUTURE);
    await openAssistant();
    fireEvent.click(screen.getByRole("button", { name: "Show all on map" }));
    const f = canvas().focus!;
    const card = turn(conv(1).id, 1, "turn-stations").assistantMessage.cards.find((c) => c.type === "stations") as { stations: { latitude: number; longitude: number }[] };
    const lats = card.stations.map((x) => x.latitude);
    const lngs = card.stations.map((x) => x.longitude);
    expect(f.bounds).toEqual({ west: Math.min(...lngs), east: Math.max(...lngs), south: Math.min(...lats), north: Math.max(...lats) });
  });
});

describe("the chat and the map together", () => {
  it("on a phone the sheet gets out of the way after a choice (and keeps its conversation)", async () => {
    setDesktop(false);
    withList(FUTURE);
    await openAssistant();
    fireEvent.click(screen.getByRole("button", { name: "Show Marine Drive Hub on the map" }));
    await waitFor(() => expect(screen.queryByRole("region", { name: "Charging assistant" })).toBeNull());
    expect(canvas().selectedStationId).toBe(D1);
    fireEvent.click(screen.getByRole("button", { name: "Open charging assistant" }));
    expect(screen.getAllByRole("region", { name: "Suggested stations" })).toHaveLength(1);
    expect(api.getConversation).toHaveBeenCalledTimes(1); // not reloaded
  });
  it("on a large screen the panel stays open beside the map", async () => {
    withList(FUTURE);
    await openAssistant();
    fireEvent.click(screen.getByRole("button", { name: "Show Marine Drive Hub on the map" }));
    expect(screen.getByRole("region", { name: "Charging assistant" })).toBeTruthy();
  });
});

describe("map credits make room for the chat", () => {
  it("the page is marked while the assistant is open, so the credits move out from under it; not when it is closed", async () => {
    api.listConversations.mockResolvedValue([]);
    const { container } = render(<Home />);
    const root = container.firstElementChild as HTMLElement;
    expect(root.hasAttribute("data-agent-open")).toBe(false);
    fireEvent.click(screen.getByRole("button", { name: "Open charging assistant" }));
    await flush();
    expect(root.hasAttribute("data-agent-open")).toBe(true);
    fireEvent.click(screen.getByRole("button", { name: "Close assistant" }));
    expect(root.hasAttribute("data-agent-open")).toBe(false);
  });
});
