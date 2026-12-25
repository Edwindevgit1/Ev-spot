/*
 * A walk-in request approved in the assistant, through the real MapHome (Phase 6f): once the request was sent, the map's own walk-in
 * card shows it, as "requested" and nothing more. Nothing else on the map changes, and nothing is shown for a request that was
 * only prepared, rejected, or is still being checked.
 */
import { act, fireEvent, render, screen } from "@testing-library/react";
import { MemoryRouter } from "react-router";
import { beforeEach, describe, expect, it, vi } from "vitest";
import type { WalkIn } from "../../walkin/constants/walkIn.types";

const hoisted = vi.hoisted(() => ({ walkIns: [] as unknown[], listWalkIns: vi.fn() }));

vi.mock("../../../hooks/reduxHooks", () => ({ useAppSelector: (sel: (s: unknown) => unknown) => sel({ auth: { user: { role: "user" } } }) }));
vi.mock("../components/MapCanvas", () => ({ MapCanvas: () => <div data-testid="canvas" /> }));
vi.mock("../../user", () => ({ UserSidebar: () => null }));
vi.mock("../components/MapSearch", () => ({ MapSearch: () => null }));
vi.mock("../components/MapControls", () => ({ MapControls: () => null, MapModeToggle: () => null }));
vi.mock("../hooks/useStations", () => ({ useStations: () => ({ stations: [], status: "ready" }) }));
vi.mock("../../../lib/map/useGeolocation", () => ({ useGeolocation: () => ({ status: "ready", current: { position: [9.97, 76.28], accuracy: 20 }, locate: () => {}, locateTick: 0 }) }));
vi.mock("../hooks/useGoogleTiles", () => ({ useGoogleTiles: () => ({ url: null }) }));
vi.mock("../hooks/useRoute", () => ({ useRoute: () => ({ route: null, loading: false, error: null }) }));
vi.mock("../hooks/useFavorites", () => ({ useFavorites: () => ({ isFavorite: () => false, toggleFavorite: () => {}, saving: false }) }));
vi.mock("../../car/services/car.service", () => ({ listCars: () => Promise.resolve([{ id: "64b0000000000000000000c1", nickname: "Nexon", connectorType: "CCS2" }]) }));
vi.mock("../../walkin/services/walkIn.service", () => ({ listWalkIns: hoisted.listWalkIns, cancelWalkIn: vi.fn(), payWalkIn: () => Promise.resolve() }));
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
  approveWalkInAction: vi.fn(),
  rejectWalkInAction: vi.fn(),
  createWalkInProposal: vi.fn(),
}));

import * as agentService from "../../agent/services/agent.service";
import * as walkInService from "../../walkin/services/walkIn.service";
import { conv, sentWalkIn, turn, walkInAction } from "../../agent/test/data";
import type { ChatAction } from "../../agent/types";
import MapHome from "./MapHome";
import { rememberOpenChat } from "../../agent/lib/openChat";

const api = vi.mocked(agentService);
const A = conv(1);
const stations = turn(A.id, 1, "turn-stations");
const STATION = "64b0000000000000000000d1";
const proposed = walkInAction({ createdAt: new Date(Date.parse(stations.assistantMessage.createdAt) + 1000).toISOString(), walkIn: { ...walkInAction().walkIn, stationId: STATION } });
const sent = sentWalkIn({ id: proposed.id, createdAt: proposed.createdAt, walkIn: proposed.walkIn });

const requested = (over: Partial<WalkIn> = {}): WalkIn => ({
  id: sent.result!.walkInId,
  active: true,
  status: "requested",
  stationId: STATION,
  stationName: "Marine Drive Hub",
  carLabel: "Nexon",
  tariffPaisePerKwh: 1200,
  requestedAt: new Date().toISOString(),
  ...over,
});

let actionsOfA: ChatAction[];
const flush = () => act(async () => {});
async function openAssistant() {
  render(
    <MemoryRouter>
      <MapHome />
    </MemoryRouter>,
  );
  await flush();
  fireEvent.click(screen.getByRole("button", { name: "Open charging assistant" }));
  await flush();
}

beforeEach(() => {
  vi.resetAllMocks();
  rememberOpenChat(A.id); // as after a reload with this chat open
  hoisted.walkIns = [];
  hoisted.listWalkIns.mockImplementation(async () => hoisted.walkIns);
  actionsOfA = [proposed];
  vi.stubGlobal("matchMedia", (q: string) => ({
    matches: q.includes("min-width: 1024px"),
    media: q,
    addEventListener() {},
    removeEventListener() {},
    addListener() {},
    removeListener() {},
    onchange: null,
    dispatchEvent: () => false,
  }));
  api.listConversations.mockResolvedValue([A]);
  api.createConversation.mockResolvedValue(A);
  api.getConversation.mockImplementation(async () => ({ conversation: A, messages: [stations.userMessage, stations.assistantMessage], actions: actionsOfA }));
});

describe("after the driver approves a walk-in request in the chat", () => {
  it("the map shows the walk-in that was made, as requested, on the card it already has", async () => {
    api.approveWalkInAction.mockImplementation(async () => {
      hoisted.walkIns = [requested()]; // EV Spot has it now
      return { action: sent, replayed: false, inProgress: false };
    });
    await openAssistant();
    expect(screen.queryByLabelText(/^Walk-in at /)).toBeNull();
    const reads = hoisted.listWalkIns.mock.calls.length;
    await act(async () => void fireEvent.click(screen.getByRole("button", { name: "Approve" })));
    await flush();
    expect(hoisted.listWalkIns.mock.calls.length).toBe(reads + 1);
    const walkInCard = screen.getByLabelText("Walk-in at Marine Drive Hub");
    expect(walkInCard.textContent).toMatch(/Waiting for the station to check a charger\./);
    expect(walkInCard.textContent).not.toMatch(/Charger reserved|Charging\b(?! without)/);
  });

  it("it shows the new walk-in even while an older, cancelled one is still on the map's card", async () => {
    hoisted.walkIns = [requested({ id: "64b0000000000000000000e9", stationName: "Old Station" })];
    const cancelWalkIn = vi.mocked(walkInService.cancelWalkIn);
    cancelWalkIn.mockResolvedValue(requested({ id: "64b0000000000000000000e9", stationName: "Old Station", active: false, status: "cancelled" }));
    api.approveWalkInAction.mockImplementation(async () => {
      hoisted.walkIns = [requested(), ...(hoisted.walkIns as WalkIn[])];
      return { action: sent, replayed: false, inProgress: false };
    });
    await openAssistant();
    await act(async () => void fireEvent.click(screen.getByRole("button", { name: "Cancel" })));
    expect(screen.getByLabelText("Walk-in at Old Station").textContent).toMatch(/Cancelled\. Nothing was charged\./);
    await act(async () => void fireEvent.click(screen.getByRole("button", { name: "Approve" })));
    await flush();
    expect(screen.getByLabelText("Walk-in at Marine Drive Hub")).toBeTruthy();
    expect(screen.queryByLabelText("Walk-in at Old Station")).toBeNull();
  });

  it("a failed read of the walk-ins changes nothing on the map, and the chat still says the request was sent", async () => {
    api.approveWalkInAction.mockImplementation(async () => {
      hoisted.listWalkIns.mockRejectedValue(new Error("offline"));
      return { action: sent, replayed: false, inProgress: false };
    });
    await openAssistant();
    await act(async () => void fireEvent.click(screen.getByRole("button", { name: "Approve" })));
    await flush();
    expect(screen.queryByLabelText(/^Walk-in at /)).toBeNull();
    expect(screen.getByText(/Request sent to the station/)).toBeTruthy();
  });
});

describe("nothing reaches the map's walk-in card unless a request was sent", () => {
  it("not when the request is only prepared, rejected, or still being checked", async () => {
    api.rejectWalkInAction.mockResolvedValue({ ...proposed, status: "rejected" });
    await openAssistant();
    const reads = hoisted.listWalkIns.mock.calls.length;
    await act(async () => void fireEvent.click(screen.getByRole("button", { name: "Reject" })));
    await flush();
    expect(hoisted.listWalkIns.mock.calls.length).toBe(reads); // no re-read, no card
    expect(screen.queryByLabelText(/^Walk-in at /)).toBeNull();
  });

  it("not for an unknown outcome", async () => {
    api.approveWalkInAction.mockResolvedValue({
      action: walkInAction({ id: proposed.id, status: "outcome_unknown", createdAt: proposed.createdAt, failure: { stage: "after_unknown", code: "UPSTREAM_UNAVAILABLE", message: "Checking…" } }),
      replayed: false,
      inProgress: false,
    });
    await openAssistant();
    const reads = hoisted.listWalkIns.mock.calls.length;
    await act(async () => void fireEvent.click(screen.getByRole("button", { name: "Approve" })));
    expect(hoisted.listWalkIns.mock.calls.length).toBe(reads);
    expect(screen.queryByLabelText(/^Walk-in at /)).toBeNull();
  });

  it("typing in the chat does not touch the map's walk-in card", async () => {
    api.sendMessage.mockResolvedValue(turn(A.id, 2, "turn-conversational"));
    await openAssistant();
    const reads = hoisted.listWalkIns.mock.calls.length;
    fireEvent.change(screen.getByRole("textbox", { name: "Message the charging assistant" }), { target: { value: "yes, request it" } });
    await act(async () => void fireEvent.click(screen.getByRole("button", { name: "Send message" })));
    expect(api.approveWalkInAction).not.toHaveBeenCalled();
    expect(hoisted.listWalkIns.mock.calls.length).toBe(reads);
    expect(screen.queryByLabelText(/^Walk-in at /)).toBeNull();
  });
});
